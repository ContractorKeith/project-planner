import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from "@modelcontextprotocol/sdk/types.js";
import { ChildProcess, spawn } from "child_process";
import { existsSync as existsSyncSync } from "fs";
import path from "path";
import os from "os";

interface QueuedCommand {
  script: string;
  resolve: (value: string) => void;
  reject: (error: Error) => void;
  timeout: NodeJS.Timeout;
}

const COMMAND_CONSTANTS = {
  BATCH_SIZE: 5,
  BATCH_DELAY: 100,
  MAX_QUEUE_SIZE: 1000,
  MAX_POOL_SIZE: 100,
  COMMAND_TIMEOUT: 30000
} as const;

interface CommandPoolEntry {
  promise: Promise<string>;
  timestamp: number;
}

class FreeCADMCPServer {
  private server: Server;
  private freecadPath: string;
  private freecadProcess: ChildProcess | null = null;
  private isReady = false;
  private isInitializing = false;
  private commandQueue: QueuedCommand[] = [];
  private currentOutput = '';
  private commandPool = new Map<string, CommandPoolEntry>();
  private processingBatch = false;

  constructor() {
    this.server = new Server({
      name: "freecad-server",
      version: "0.1.0",
      capabilities: {
        tools: {},
      },
    });

    // Default FreeCAD paths for different platforms
    this.freecadPath = this.detectFreeCADPath();
    this.setupToolHandlers();
  }

  private detectFreeCADPath(): string {
    const platform = os.platform();
    
    // Common FreeCAD installation paths - prioritize command-line versions
    const paths = {
      win32: [
        "C:\\Program Files\\FreeCAD 0.21\\bin\\FreeCADCmd.exe", // Command line version first
        "C:\\Program Files\\FreeCAD\\bin\\FreeCADCmd.exe",
        "C:\\Program Files\\FreeCAD 0.21\\bin\\FreeCAD.exe",
        "C:\\Program Files\\FreeCAD\\bin\\FreeCAD.exe"
      ],
      darwin: [
        "/Applications/FreeCAD.app/Contents/MacOS/FreeCADCmd", // Command line version first
        "/Applications/FreeCAD.app/Contents/MacOS/FreeCAD",
        "/Applications/FreeCAD.app/Contents/bin/FreeCAD",
        "/usr/local/bin/freecad"
      ],
      linux: [
        "/usr/bin/freecadcmd", // Command line version first
        "/usr/local/bin/freecadcmd",
        "/usr/bin/freecad",
        "/usr/local/bin/freecad",
        "/opt/freecad/bin/freecad"
      ]
    };

    // Try to find the first existing path
    const platformPaths = paths[platform as keyof typeof paths] || [];
    
    for (const path of platformPaths) {
      try {
        // Check if file exists
        if (existsSyncSync(path)) {
          console.error(`Using FreeCAD at: ${path}`);
          return path;
        }
      } catch (e) {
        // Continue to next path
      }
    }

    console.error("FreeCAD not found in standard locations, trying PATH");
    return "freecad"; // Fallback to PATH
  }

  private setupToolHandlers() {
    this.server.setRequestHandler(ListToolsRequestSchema, async () => {
      return {
        tools: [
          {
            name: "create_box",
            description: "Create a box/cube in FreeCAD with specified dimensions",
            inputSchema: {
              type: "object",
              properties: {
                length: {
                  type: "number",
                  description: "Length of the box in mm"
                },
                width: {
                  type: "number", 
                  description: "Width of the box in mm"
                },
                height: {
                  type: "number",
                  description: "Height of the box in mm"
                },
                name: {
                  type: "string",
                  description: "Name for the box object",
                  default: "Box"
                }
              },
              required: ["length", "width", "height"]
            }
          },
          {
            name: "create_cylinder",
            description: "Create a cylinder in FreeCAD",
            inputSchema: {
              type: "object",
              properties: {
                radius: {
                  type: "number",
                  description: "Radius of the cylinder in mm"
                },
                height: {
                  type: "number",
                  description: "Height of the cylinder in mm"
                },
                name: {
                  type: "string",
                  description: "Name for the cylinder object",
                  default: "Cylinder"
                }
              },
              required: ["radius", "height"]
            }
          },
          {
            name: "create_sphere",
            description: "Create a sphere in FreeCAD",
            inputSchema: {
              type: "object",
              properties: {
                radius: {
                  type: "number",
                  description: "Radius of the sphere in mm"
                },
                name: {
                  type: "string",
                  description: "Name for the sphere object",
                  default: "Sphere"
                }
              },
              required: ["radius"]
            }
          },
          {
            name: "boolean_operation",
            description: "Perform boolean operations between objects",
            inputSchema: {
              type: "object",
              properties: {
                operation: {
                  type: "string",
                  enum: ["union", "cut", "common"],
                  description: "Type of boolean operation"
                },
                object1: {
                  type: "string",
                  description: "Name of the first object"
                },
                object2: {
                  type: "string", 
                  description: "Name of the second object"
                },
                result_name: {
                  type: "string",
                  description: "Name for the result object",
                  default: "BooleanResult"
                }
              },
              required: ["operation", "object1", "object2"]
            }
          },
          {
            name: "save_document",
            description: "Save the current FreeCAD document",
            inputSchema: {
              type: "object",
              properties: {
                filename: {
                  type: "string",
                  description: "Filename to save (with .FCStd extension)"
                },
                path: {
                  type: "string",
                  description: "Directory path to save the file",
                  default: "."
                }
              },
              required: ["filename"]
            }
          },
          {
            name: "list_objects",
            description: "List all objects in the current FreeCAD document",
            inputSchema: {
              type: "object",
              properties: {},
              additionalProperties: false
            }
          },
          {
            name: "execute_python_script",
            description: "Execute a custom Python script in FreeCAD",
            inputSchema: {
              type: "object",
              properties: {
                script: {
                  type: "string",
                  description: "Python script to execute in FreeCAD context"
                }
              },
              required: ["script"]
            }
          }
        ]
      };
    });

    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const { name, arguments: args } = request.params;

      try {
        switch (name) {
          case "create_box":
            return await this.createBox(args as any);
          case "create_cylinder":
            return await this.createCylinder(args as any);
          case "create_sphere":
            return await this.createSphere(args as any);
          case "boolean_operation":
            return await this.booleanOperation(args as any);
          case "save_document":
            return await this.saveDocument(args as any);
          case "list_objects":
            return await this.listObjects();
          case "execute_python_script":
            return await this.executePythonScript(args as any);
          default:
            throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${name}`);
        }
      } catch (error) {
        throw new McpError(
          ErrorCode.InternalError,
          `Error executing ${name}: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    });
  }

  async initialize(): Promise<void> {
    if (this.freecadProcess && this.isReady) return;
    if (this.isInitializing) {
      // Wait for initialization to complete
      while (this.isInitializing) {
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      return;
    }

    this.isInitializing = true;

    try {
      const env = {
        ...process.env,
        'DISPLAY': '',
        'FREECAD_SUPPRESS_NAVIGATION_WARNINGS': '1',
        'QT_QPA_PLATFORM': 'offscreen',
        'MPLBACKEND': 'Agg'
      };

      console.log('Starting persistent FreeCAD process...');
      
      this.freecadProcess = spawn(this.freecadPath, ['--console'], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env,
        detached: false
      });

      this.setupProcessHandlers();
      await this.waitForReady();
      
      console.log('FreeCAD process ready for commands');
    } finally {
      this.isInitializing = false;
    }
  }

  private setupProcessHandlers(): void {
    if (!this.freecadProcess) return;

    this.freecadProcess.stdout!.on('data', (data) => {
      const output = data.toString();
      this.currentOutput += output;
      
      // Check for command completion marker
      if (output.includes('COMMAND_COMPLETE_MARKER')) {
        this.handleCommandComplete();
      }
      
      // Check if FreeCAD is ready for commands
      if (output.includes('FreeCAD Console mode') || 
          output.includes('>>>') || 
          output.includes('Type help()')) {
        this.isReady = true;
      }
    });

    this.freecadProcess.stderr!.on('data', (data) => {
      const stderrStr = data.toString();
      if (!this.isCommonWarning(stderrStr)) {
        console.error('FreeCAD stderr:', stderrStr);
      }
    });

    this.freecadProcess.on('close', (code) => {
      console.log(`FreeCAD process closed with code ${code}`);
      this.cleanup();
    });

    this.freecadProcess.on('error', (error) => {
      console.error('FreeCAD process error:', error);
      this.cleanup();
    });
  }

  private async waitForReady(): Promise<void> {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error('FreeCAD failed to start within 30 seconds'));
      }, 30000);

      const checkReady = () => {
        if (this.isReady) {
          clearTimeout(timeout);
          resolve();
        } else {
          setTimeout(checkReady, 100);
        }
      };
      
      checkReady();
    });
  }

  async executeFreeCADScript(script: string): Promise<string> {
    if (!this.freecadProcess || !this.isReady) {
        await this.initialize();
    }

    // Enforce memory limits
    this.enforceMemoryLimits();

    const cacheKey = this.generateScriptHash(script);
    const existingCommand = this.commandPool.get(cacheKey);
    
    if (existingCommand && Date.now() - existingCommand.timestamp < 1000) {
        return existingCommand.promise;
    }

    const commandPromise = new Promise<string>((resolve, reject) => {
        const timeout = setTimeout(() => {
            this.commandPool.delete(cacheKey);
            reject(new Error('FreeCAD operation timed out after 30 seconds'));
        }, COMMAND_CONSTANTS.COMMAND_TIMEOUT);

        this.commandQueue.push({
            script,
            resolve: (output) => {
                clearTimeout(timeout);
                this.commandPool.delete(cacheKey);
                resolve(output);
            },
            reject: (error) => {
                clearTimeout(timeout);
                this.commandPool.delete(cacheKey);
                reject(error);
            },
            timeout
        });

        if (this.commandQueue.length === 1 && !this.processingBatch) {
            this.processBatch();
        }
    });

    this.commandPool.set(cacheKey, {
        promise: commandPromise,
        timestamp: Date.now()
    });

    return commandPromise;
}

  private executeNextCommand(): void {
    if (this.commandQueue.length === 0 || !this.freecadProcess) return;

    const command = this.commandQueue[0];
    
    if (!command) {
      this.handleCommandError(new Error('No command to execute'));
      return;
    }

    // Wrap script with proper Python syntax and error handling
    const wrappedScript = [
      'try:',
      '    import FreeCAD',
      '    import Part',
      '    ' + command.script.trim().replace(/\n/g, '\n    '),  // Indent user script
      '    print("COMMAND_COMPLETE_MARKER")',
      'except Exception as e:',
      '    print(f"ERROR: {str(e)}")',
      '    print("COMMAND_COMPLETE_MARKER")',
      ''  // Add empty line at end
    ].join('\n');

    this.currentOutput = '';
    
    try {
      this.freecadProcess.stdin!.write(wrappedScript + '\n');
    } catch (error) {
      console.error('Failed to write to FreeCAD process:', error);
      this.handleCommandError(new Error('Failed to communicate with FreeCAD process'));
    }
}

  private handleCommandComplete(): void {
      if (this.commandQueue.length === 0) return;

      const command = this.commandQueue.shift()!;
      clearTimeout(command.timeout);
      
      // Process output more efficiently
      const output = this.processOutput(this.currentOutput);
      
      if (output.startsWith('ERROR:')) {
        command.reject(new Error(output.slice(6))); // Using slice instead of substring
      } else {
        command.resolve(output);
      }

      this.currentOutput = ''; // Reset for next command
      
      // Process next batch if available
      if (this.commandQueue.length > 0 && !this.processingBatch) {
        queueMicrotask(() => this.processBatch());
      }
  }

  private handleCommandError(error: Error): void {
    if (this.commandQueue.length === 0) return;

    const command = this.commandQueue.shift()!;
    clearTimeout(command.timeout);
    command.reject(error);

    // Continue with next command
    if (this.commandQueue.length > 0) {
      setTimeout(() => this.executeNextCommand(), 100);
    }
  }

  private async processBatch(): Promise<void> {
      if (this.commandQueue.length === 0 || this.processingBatch) return;

      this.processingBatch = true;
      const batchSize = Math.min(COMMAND_CONSTANTS.BATCH_SIZE, this.commandQueue.length);
      
      try {
          for (let i = 0; i < batchSize; i++) {
              await this.executeNextCommand();
          }
      } finally {
          this.processingBatch = false;
      }

      if (this.commandQueue.length > 0) {
          setTimeout(() => this.processBatch(), COMMAND_CONSTANTS.BATCH_DELAY);
      }
  }

  private processOutput(output: string): string {
      if (!output) return '';
      const parts = output.split('COMMAND_COMPLETE_MARKER', 1);
      return parts[0]?.trim() || '';
  }

  private isCommonWarning(stderr: string): boolean {
    const commonWarnings = [
      '3DconnexionNavlib',
      'dlopen',
      'no such file',
      'not in dyld cache',
      'Qt',
      'libGL',
      'OpenGL',
      'QStandardPaths',
      'QXcbConnection'
    ];
    
    return commonWarnings.some(warning => stderr.includes(warning));
  }

  private cleanup(): void {
      this.isReady = false;
      this.freecadProcess = null;
      this.processingBatch = false;
      
      // Clear command queue
      while (this.commandQueue.length > 0) {
          const command = this.commandQueue.shift()!;
          clearTimeout(command.timeout);
          command.reject(new Error('FreeCAD process terminated'));
      }

      // Clear command pool
      this.commandPool.clear();
      
      // Reset output buffer
      this.currentOutput = '';
  }

  async shutdown(): Promise<void> {
    if (this.freecadProcess) {
      this.freecadProcess.kill('SIGTERM');
      
      // Wait a bit for graceful shutdown
      await new Promise(resolve => setTimeout(resolve, 1000));
      
      if (this.freecadProcess && !this.freecadProcess.killed) {
        this.freecadProcess.kill('SIGKILL');
      }
    }
    
    this.cleanup();
  }

  private enforceMemoryLimits(): void {
    // Trim command queue if too large
    if (this.commandQueue.length > COMMAND_CONSTANTS.MAX_QUEUE_SIZE) {
        const excess = this.commandQueue.splice(COMMAND_CONSTANTS.MAX_QUEUE_SIZE);
        excess.forEach(cmd => {
            clearTimeout(cmd.timeout);
            cmd.reject(new Error('Command queue overflow'));
        });
    }

    // Clean up old entries from command pool
    const now = Date.now();
    for (const [key, entry] of this.commandPool.entries()) {
        if (now - entry.timestamp > COMMAND_CONSTANTS.COMMAND_TIMEOUT) {
            this.commandPool.delete(key);
        }
    }

    // Trim command pool if too large
    if (this.commandPool.size > COMMAND_CONSTANTS.MAX_POOL_SIZE) {
        const entries = Array.from(this.commandPool.entries());
        entries
            .sort(([, a], [, b]) => a.timestamp - b.timestamp)
            .slice(0, entries.length - COMMAND_CONSTANTS.MAX_POOL_SIZE)
            .forEach(([key]) => this.commandPool.delete(key));
    }
}

private generateScriptHash(script: string): string {
    let hash = 0;
    for (let i = 0; i < script.length; i++) {
        const char = script.charCodeAt(i);
        hash = ((hash << 5) - hash) + char;
        hash = hash & hash;
    }
    return hash.toString(36);
}

  // Tool implementations
  async createBox(args: { length: number; width: number; height: number; name?: string }) {
    const script = `
# Get or create document
doc = FreeCAD.ActiveDocument
if doc is None:
    doc = FreeCAD.newDocument("Unnamed")

# Create box
box = doc.addObject("Part::Box", "${args.name || 'Box'}")
box.Length = ${args.length}
box.Width = ${args.width}
box.Height = ${args.height}

doc.recompute()
print(f"SUCCESS: Created box: {box.Name} with dimensions ${args.length}x${args.width}x${args.height}mm")
`;

    const result = await this.executeFreeCADScript(script);
    return {
      content: [
        {
          type: "text",
          text: `Successfully created box with dimensions ${args.length}x${args.width}x${args.height}mm\n${result}`
        }
      ]
    };
  }

  async createCylinder(args: { radius: number; height: number; name?: string }) {
    const script = `
# Get or create document
doc = FreeCAD.ActiveDocument
if doc is None:
    doc = FreeCAD.newDocument("Unnamed")

# Create cylinder
cylinder = doc.addObject("Part::Cylinder", "${args.name || 'Cylinder'}")
cylinder.Radius = ${args.radius}
cylinder.Height = ${args.height}

doc.recompute()
print(f"SUCCESS: Created cylinder: {cylinder.Name} with radius ${args.radius}mm and height ${args.height}mm")
`;

    const result = await this.executeFreeCADScript(script);
    return {
      content: [
        {
          type: "text",
          text: `Successfully created cylinder with radius ${args.radius}mm and height ${args.height}mm\n${result}`
        }
      ]
    };
  }

  async createSphere(args: { radius: number; name?: string }) {
    const script = `
# Get or create document
doc = FreeCAD.ActiveDocument
if doc is None:
    doc = FreeCAD.newDocument("Unnamed")

# Create sphere
sphere = doc.addObject("Part::Sphere", "${args.name || 'Sphere'}")
sphere.Radius = ${args.radius}

doc.recompute()
print(f"SUCCESS: Created sphere: {sphere.Name} with radius ${args.radius}mm")
`;

    const result = await this.executeFreeCADScript(script);
    return {
      content: [
        {
          type: "text",
          text: `Successfully created sphere with radius ${args.radius}mm\n${result}`
        }
      ]
    };
  }

  async booleanOperation(args: { operation: string; object1: string; object2: string; result_name?: string }) {
    const script = `
doc = FreeCAD.ActiveDocument
if doc is None:
    raise Exception("No active document")

# Get objects
obj1 = doc.getObject("${args.object1}")
obj2 = doc.getObject("${args.object2}")

if obj1 is None:
    raise Exception("Object '${args.object1}' not found")
if obj2 is None:
    raise Exception("Object '${args.object2}' not found")

# Perform boolean operation
operation = "${args.operation}"
result_name = "${args.result_name || 'BooleanResult'}"

if operation == "union":
    result = doc.addObject("Part::Fuse", result_name)
elif operation == "cut":
    result = doc.addObject("Part::Cut", result_name)
elif operation == "common":
    result = doc.addObject("Part::Common", result_name)
else:
    raise Exception(f"Unknown operation: {operation}")

result.Base = obj1
result.Tool = obj2

doc.recompute()
print(f"SUCCESS: Created {operation} between ${args.object1} and ${args.object2} -> {result_name}")
`;

    const result = await this.executeFreeCADScript(script);
    return {
      content: [
        {
          type: "text",
          text: `Successfully performed ${args.operation} operation between ${args.object1} and ${args.object2}\n${result}`
        }
      ]
    };
  }

  async saveDocument(args: { filename: string; path?: string }) {
    const savePath = path.join(args.path || ".", args.filename);
    const script = `
doc = FreeCAD.ActiveDocument
if doc is None:
    raise Exception("No active document to save")

doc.saveAs("${savePath}")
print(f"SUCCESS: Document saved as: ${savePath}")
`;

    const result = await this.executeFreeCADScript(script);
    return {
      content: [
        {
          type: "text",
          text: `Successfully saved document to ${savePath}\n${result}`
        }
      ]
    };
  }

  async listObjects() {
    const script = `
doc = FreeCAD.ActiveDocument
if doc is None:
    print("No active document")
else:
    objects = doc.Objects
    if len(objects) == 0:
        print("No objects in document")
    else:
        print("Objects in document:")
        for obj in objects:
            print(f"- {obj.Name} ({obj.TypeId})")
`;

    const result = await this.executeFreeCADScript(script);
    return {
      content: [
        {
          type: "text",
          text: `Document objects:\n${result}`
        }
      ]
    };
  }

  async executePythonScript(args: { script: string }) {
    const script = `
# Get or create document
doc = FreeCAD.ActiveDocument
if doc is None:
    doc = FreeCAD.newDocument("Unnamed")

# Make common modules available
import Draft
import Sketcher

# User script
${args.script}

doc.recompute()
print("SUCCESS: Script executed successfully")
`;

    const result = await this.executeFreeCADScript(script);
    return {
      content: [
        {
          type: "text",
          text: `Script execution result:\n${result}`
        }
      ]
    };
  }

   async run() {
    const transport = new StdioServerTransport();
    await this.server.connect(transport);
    console.error("FreeCAD MCP server running on stdio");
  }
}



// Start the server
const server = new FreeCADMCPServer();
server.run().catch(console.error);