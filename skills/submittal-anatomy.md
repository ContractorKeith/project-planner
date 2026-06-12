---
name: submittal-anatomy
description: Reference for understanding fence contractor submittal packages. Use this when the user is planning a tool that produces, assembles, or manipulates submittals — especially 2D scaled drawings with title blocks, detail sheets, and redline site plans. Trigger when you hear "submittal", "bid package", "detail sheet", "title block", or "cut sheet" in a fence/construction context.
---

# Submittal Anatomy

## Purpose
Define the structure and components of a fence contractor submittal package so the AI understands what the user is trying to produce.

---

## What is a submittal?

A submittal package is a set of scaled 2D drawings submitted with a bid or after contract award. It shows the client/GC exactly what fence products will be installed and where. It is NOT a 3D model — it's a flat, print-ready document (typically PDF).

---

## Page types (in typical order)

### 1. Detail sheets
- Scaled 2D drawings of fence sections and gates
- Show product dimensions, materials, post spacing, hardware
- Sourced from manufacturer/supplier spec sheets (e.g., Catalyst, Ameristar, Plyco)
- May be lightly edited or annotated by the contractor
- One detail sheet per product type or fence style

### 2. Redline site plan
- A faded/lightened copy of the project's landscape or site plan as the background
- Fence locations drawn over it in bold (the "redline")
- Measurements/dimensions along each fence run
- Gate locations marked with swing direction
- This is the drawing the user creates in ArcSite

### 3. Cover sheet (optional, project-dependent)
- Project name, contractor info, table of contents
- Not always present on smaller bids

---

## Title block (appears on every page)

| Field | Example |
|---|---|
| Company name | Central City Fence (CCF) |
| Company logo | Top corner of title block |
| Project name/address | Vero Storage — 1234 Main St |
| Drawn by | Initials or name of person who created the drawing |
| Date | Date of submittal |
| Sheet number | CCF-1, CCF-2, etc. (company prefix + sequential number) |
| Revision block | Table for revision date, description, and initial — blank on first submittal |

---

## Key characteristics

- **Page count varies** — typically 3-8 pages per project, depends on number of fence types and gates
- **Scale matters** — drawings must be to scale (e.g., 1/4" = 1', 1/8" = 1') so GCs can verify dimensions
- **Print-ready PDF** — final output is a single PDF, often on 24x36 or 11x17 paper size
- **Supplier cut sheets** — the raw PDFs from manufacturers that get incorporated as detail sheets
- **ArcSite** — the tool used for creating the fence layout drawing (the redline), which then needs to be placed on a scaled page with the title block

---

## Workflow (current state)

1. Estimator receives supplier/manufacturer PDF spec sheets during bidding
2. Estimator creates fence layout in ArcSite (or receives site plan from GC)
3. **GAP: No one currently assembles these into a formatted submittal package**
4. Previously done by an architect who has since left

---

## Common failure modes to avoid

- Confusing "submittal" with a quote or proposal — submittals are drawings, not pricing
- Assuming 3D or CAD expertise — the user needs 2D, print-ready output
- Overcomplicating the drawing tools — the detail sheets already exist as supplier PDFs; the main creation work is the redline site plan and title block assembly
- Ignoring scale — a submittal that isn't to scale is useless
