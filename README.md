# <img src="./resources/synapse-icon.png" width="40" height="40" /> SYNAPSE

> **Visual Architecture Engine for LLM Systems**

**Don't read the code. See the architecture.**

Software is not hard because of code.

Software is hard because of invisible relationships.

SYNAPSE transforms source code into an explorable architecture map,
allowing engineers to visualize dependencies, execution flow,
bottlenecks, and system-wide interactions across large software systems.

[![Version](https://img.shields.io/badge/version-v0.3.34.76-brightgreen.png)](https://github.com/dogsinatas29/SYNAPSE/releases/tag/v0.3.34.76)
[![Latest Release](https://img.shields.io/badge/latest-v0.3.34.76-orange.png)](https://github.com/dogsinatas29/SYNAPSE/releases/tag/v0.3.34.76)
![Status](https://img.shields.io/badge/status-Experimental-blue.png)

[🇰🇷 한국어 버전](./README.ko.md)

---

SYNAPSE helps you understand systems.

From hundreds of files and thousands of dependencies,
to the handful of nodes that actually matter.

## How SYNAPSE Understands System Architecture

| 1. Global Dependency Map | 2. Filter Noise |
| :---: | :---: |
| ![Global Dependency Map](assets/1.png) | ![Filter Noise](assets/2.png) |
| *"This is what real projects look like"* | *"Removes the noise"* |
| **3. Focus on Core Nodes** | **4. Traffic Heatmap** |
| ![Focus on Core Nodes](assets/3.png) | ![Traffic Heatmap](assets/4.png) |
| *"Tells you where to look"* | *"Shows you what matters most"* |

---

# Why SYNAPSE?

Modern software is no longer written by one person.

The problem is not writing code.

The problem is understanding how thousands of files,
multiple developers,
and distributed systems interact as a whole.

SYNAPSE turns source code into a visual architecture map.

It allows architects and senior engineers to:

* Identify architectural bottlenecks
* Trace dependency chains
* Visualize project-wide logic structures
* Collect remote team outputs through Harvest
* Review large codebases without manually traversing files

SYNAPSE focuses on visibility first.

Not synchronization.
Not issue tracking.
Not source control.

Visibility.

---

# Who Is It For?

### Architecture Review
* Tech Leads
* Staff Engineers
* CTOs

For those who need to grasp the structure of massive projects and trace dependencies.

### Distributed Development Teams
* Remote work teams
* VM-based development environments
* Multi-OS environments

For teams that need to visualize outputs created by multiple people in one unified space.

### Legacy & Brownfield Projects
* Old codebases
* Undocumented projects
* Systems with hard-to-understand structures

For those who want to see the architecture before reading the code.

## 📸 Demo

![Interaction Demo](assets/synapse_feature_demo.webp)
*Zoom, Layer Visibility, and Traffic Heatmap demonstration.*

![Zoom Detail Demo](assets/synapse_zoom_detail.webp)
*Deep Zoom detail showing icons, badges, and tooltips.*

![Topology View](assets/v0.3.21/synapse_topology_v0.3.21.png)
SYNAPSE uses a rich visual vocabulary to communicate the nature and health of your architecture.

### 1. 📄 Entity Types (Identity Icons)
Defines the physical nature or architectural role of the node.

> *Note: Border color and glow are determined dynamically by **Node Status & Role Overlays** (`SYNAPSE_THEME.getFullNodeStyle`), rather than per-entity border colors.*

| Icon | Type | Meaning | Visual Style |
| :--- | :--- | :--- | :--- |
| 📄 | Active Source | A physical source file (Logic, Config, etc.). | Solid border (`#a89984`), base fill (`#3c3836`) |
| ⚡ | Atomic Logic | Core / entry / atomic logic file (`atomic`, `core`, `entry`, `hasAtomicSignature`). *(Also shown for `Awaiting Approval`)* | Purple glow (`#8a2be2`) when `DTR >= 0.7` |
| 📁 | Folder | A directory structure cluster. | Folder cluster container (`📁` collapsed / `📂` expanded) |
| ☁️ / 🌐 / 🗄️ | External | External dependency (`api` → `☁️`, `db`/`sql` → `🗄️`, general libraries like `os`, `fs` → `🌐`). | Dashed green border (`#8ec07c`, `dash [5, 5]`) |
| 📚 | Doc Shelf | Milestone, release note, architecture document (`.md`, `.txt`). | Hidden by default on canvas (`doc_shelf` cluster) |
| 🧪 | Test Case | Unit tests and validation scripts (`.test.`, `_test`). | Standard box (border follows node status/role) |
| 🧩 | Component | Modular UI or logical component unit (`logic` type). | Standard box (border follows node status/role) |
| ⚙️ | Processor | Engine, processor, or renderer (`engine`, `processor`, `renderer`). | Standard box (border follows node status/role) |
| 🤝 | Service | Shared service or provider (`service`, `provider`). | Standard box (border follows node status/role) |
| ⛩️ | Gate | Router, controller, validator, or gate (`router`, `controller`, `gate`). | Diamond shape |
| 📋 | Data Record | Config, DB schema, model, or table (`CONFIG`/`DATA`, `schema`, `model`, `table`). | Thick border (`4px`, `#83a598`), teal fill (`#076678`) for `CONFIG`/`DATA` |
| 👻 | Ghost Source | Referenced internal source missing physical file. | Dashed grey border (`#928374`, `dash [4, 4]`), `0.6` opacity |

### 2. 🎨 Node Status & Glow
Defines the current reasoning state and visual prominence of the node.

| Status | Visual Hint | Color | Meaning |
| :--- | :--- | :--- | :--- |
| **Active** | ✅ / solid border | `#83a598` | Verified and currently active in the codebase (`status === 'active'`). |
| **High DTR** | purple glow | `#8a2be2` | High deterministic reasoning density (`dtr >= 0.7`). |
| **Proposed / Pending** | ❓ / pulsing dashed border | `#fabd2f` | Proposed architectural node (`proposed` / `pending`). |
| **Ghost** | dashed border | `#928374` | Unmaterialized or missing referenced file (`0.6` opacity). |
| **Deleted** | ❌ / dimmed | `#282828` | Decommissioned/deleted node (`0.3` opacity). |
| **Warning** | ⚠️ / red border & glow | `#fb4934` | Error or structural warning detected (`warning` / `isError`). |
| **Necrosis** | 💀 | `#1d2021` / `#fb4934` | Fatal logic/syntax failure; dark fill with `#fb4934` border. |
| **Tombstone** | 🪦 | `#1d2021` | Irrecoverable failure state (`error_tombstone`). |

### 3. ➡️ Logic & Flow Markers
Markers and shapes used by `SYNAPSE_THEME` across Flow/Detail/Edge views.

| Icon | Type | Meaning |
| :--- | :--- | :--- |
| ↻ / 🔁 | Loop | Iterative logic (theme `loop` token `↻`, hexagon shape for `loop`/`iter`, `loop` edge icon `🔁`). |
| ◈ | Decision | Branching/validation logic (diamond shape for `validator`, `checker`, `router`, `gate`, `is_*`). |
| 🖨️ | Output | Terminal logging or output (`print:` / `console.log` node icon + parallelogram shape). |
| 📡 | Signal | Function call / RPC signal (`call` edge icon & validation-in-progress indicator). |
| 📊 | Payload | Data flow edge icon (`data_flow`). |
| 🕒 | Async / Reserved | Theme `async` token & Reserved Cluster (`sys_cluster_reserved`) marker. |

### 4. ⚠️ Hazard & Purification Markers
Visual indicators rendered for architectural faults and broken dependencies.

| Icon | Type | Meaning | Visual Style |
| :--- | :--- | :--- | :--- |
| 💀 | Necrosis | Node diagnostic/architectural failure (`necroticNodeIds` / `error_necrosis`). | Dark `#1d2021` fill, `#fb4934` border, radial gradient + `💀` at zoom > `0.8` |
| 🪦 | Tombstone | Persistent unrecoverable state (`error_tombstone`). | Dark `#1d2021` fill + `🪦` marker |
| 💥 | Fracture | Broken dependency or cross-boundary fracture (`broken_fracture`). | Dotted `#fb4934` edge (`3px`) + `💥` edge icon |
| ⚠️ | Warning / Fault | Node error state (`warning` / `isError`). | Red `#fb4934` border & glow |

### 5. ✅ Interaction & Approval Badges
Badges representing confirmation, validation, and lock state on nodes and edges.

| Badge | Status | Meaning |
| :--- | :--- | :--- |
| ✅ | Confirmed | Confirmed edge badge (`confirmed`) & edge confirmation action. |
| 🤖 | AI Validated | AI validation edge badge (`validation.isAi`) & reasoning indicator. |
| ❓ | Pending | Proposed/pending node badge (bottom-right) & pending edge badge (`pending_confirm`). |
| ❌ | Error / Delete | Invalid edge hazard badge (`!validation.valid`) & Edit Logic delete badge. |
| 🔒 | Locked | Node locked indicator (`node.data.isLocked`, top-right) & Edit Mode OFF state. |

### 🔗 Edge & Line Conventions
SYNAPSE uses distinct colors and styles (`SYNAPSE_THEME.EDGES` / `getEdgeStyle`) to represent logical connections and data flows.

| Edge Type | Color | Style & Thickness | Icon | Meaning |
| :--- | :--- | :--- | :--- | :--- |
| **Dependency** | `#ebdbb2` | solid `2px` | 🔗 | Standard module dependency or import. |
| **Reference / Include** | `#928374` | dashed `1.5px` (`[4, 4]`) | 🔗 / 📝 | Soft inclusion (`include`) or reference (`reference`). |
| **Data Flow** | `#83a598` | solid `3px` | 📊 | Data transfer or payload movement (`data_flow`). |
| **Event / Call** | `#fe8019` | solid `2px` | ⚡ / 📡 | Event triggers (`event`, `⚡`) or function calls (`call`, `📡`). |
| **Conditional** | `#d3869b` | solid `1px` | ❓ | Conditional branches (`conditional`). |
| **API Call** | `#8ec07c` | dashed `2px` (`[4, 4]`) | 🌐 | External API or cross-service network calls (`api_call`). |
| **DB Query** | `#d3869b` | solid `3px` | 🛢️ | Database queries or mutations (`db_query`). |
| **Loop / Back** | `#fe8019` | dotted `2px` (`[2, 4]`) | 🔁 | Loop-backs (`loop` / `loop_back`) or reverse logic flow. |
| **Broken Fracture** | `#fb4934` | dotted `3px` (`[2, 2]`) | 💥 | Broken/fractured dependency edge (`broken_fracture`). |
| **Highlighted** | `#fabd2f` | solid `5px` | ➤ | Active hovered or selected path (`highlighted`). |

## 🚀 Quick Start

Launch your visual architecture journey in seconds.

### 1. Install Extension
Download the latest `.vsix` from [Releases](https://github.com/dogsinatas29/SYNAPSE/releases) and run:
```bash
code --install-extension synapse-visual-architecture-v0.3.34.76.vsix
```

### 2. Launch Canvas
Click the **🧠 Canvas icon** in the editor title bar or Sidebar.

### 3. Instant Analysis
Select **"Lite Bootstrap"** to automatically discover your project architecture.

---

## ✨ Key Features

- **🧠 Real-time Graph Visualization**: Live network mapping of your project.
- **🚫 Hybrid Blacklist System**: Intelligent exclusion of noise (node_modules, dist) with O(1) path matching.
- **🖱️ Explorer Context Integration**: Right-click any file/folder to trigger `SYNAPSE: Toggle Blacklist` or `SYNAPSE: Toggle Analysis Scope Exclusion` and refresh the graph.
  ![Explorer Menu](assets/v0.3.23/synapse_explorer_menu.png)
- **🔍 N-hop Focus View**: Automated identification of critical core nodes.
- **⚠️ Diagnostic Intelligence**: Real-time architectural analysis (R1-R5).
- **🧩 AI Scan Integration**: Unified scanning engine for TypeScript/JS, Python, Rust, C/C++, Java, Kotlin, and Go.
- **Semantic Zoom (LOD)**: Navigate thousands of nodes with performance optimization.

---

## 🔍 Semantic Analysis & Layer Visibility

SYNAPSE provides powerful semantic filters to analyze massive graphs by controlling layer visibility and isolating critical logic paths.

| 1. Default View | 2. Hide Leaf (Noise Reduction) |
| :---: | :---: |
| ![Default View](assets/v0.3.22/synapse_default_view.png) | ![Hide Leaf](assets/v0.3.22/synapse_hide_lead.png) |
| **3. Focus Top Nodes (N-hop)** | **4. Traffic Heatmap (Beta)** |
| ![Focus Top](assets/v0.3.22/synapse_focus_top.png) | ![Traffic Heatmap](assets/v0.3.22/synapse_traffic_heatmap.png) |


### Example

**Full Graph:**
```text
A ─ B ─ C ─ D ─ E  
│   │  
F   G ─ H ─ I  
```

---

**Focus View (N = 1, Center = C):**
```text
B ─ C ─ D  
    │  
    G  
```

---

**Focus View (N = 2, Center = C):**
```text
A ─ B ─ C ─ D ─ E  
│       │  
F       G ─ H  
```

### Why it matters
- **Instant Scope Reduction**: Narrow down debugging range in massive graphs.
- **Path Tracing**: Rapidly trace specific execution flows.
- **Local Anomaly Detection**: Identify structural defects within a localized area.

### 🔀 Auto-Generated Flowchart (Flow View)
SYNAPSE automatically generates a Flowchart showing logical flows based on the architectural structure.

**Flowchart Generation Requirements:**
- The graph must contain at least one valid logic or data flow edge (e.g., `Flow`, `Calls`, `Depends`).
- Nodes must share connected logical context rather than being isolated singletons.
- Accessible via the `View -> Flow View` menu at the top of the UI.

![Flow View Screenshot](assets/network/flowview.png)
Flowchart View

![Flow View Screenshot 2](assets/network/flow2.png)
Inspect individual node details directly inside the Flowchart view

![Network Attached Flow View](assets/network/network_attached_flowview.png)
Logic from network-attached clients is also included in the Flowchart.

---

## 📂 Cluster Visibility

SYNAPSE provides a **Cluster Visibility Panel** to effectively manage massive architectures. It offers a file-explorer-like hierarchical view to grasp and control complex folder (cluster) structures at a glance.

![Cluster Visibility](assets/cluster_visibility2.png)

### Quick Actions
- **Collapse All -**: Collapses all clusters in the tree, showing only the highest-level groupings.
- **Roots Only**: Expands only the root clusters while keeping deeper levels collapsed.
- **Expand All +**: Expands all clusters in the tree to show their full contents.

### 1. Intuitive Hierarchy & Recursive Counting
The visibility panel reflects your project's actual folder structure. The number next to a folder indicates the **accumulated total of all nodes (files)** contained within it and all its subfolders. You can instantly know how many components are inside a module just by looking at the top-level folder.

![Cluster Fold](assets/cluster_fold.png)

### 2. Cascade Visibility Toggling
You can toggle the visibility of specific folders using the checkboxes. When you toggle a parent folder, **the visibility state automatically cascades to all its descendant folders**. This allows you to hide or reveal massive modules containing hundreds of nodes with a single click.

### 3. Real-time REVEAL Navigation
Clicking the `→` (REVEAL) button next to a folder smoothly navigates the canvas camera directly to where its nodes are clustered. Even if you have manually dragged nodes around, it **tracks the real-time physics coordinates** and centers them perfectly on your screen.

### 4. Network Attached Client Identification
Clusters created by clients connected to the network are clearly distinguished in the visibility panel. The system automatically prepends the client's account name (e.g., `[username]`) to their cluster names, keeping remote namespaces perfectly isolated and easily identifiable.

![Network Attached Cluster](assets/network_attached_cluster.png)

---

## 🌾 Harvest


Harvest is a snapshot-based collection system where the Architect (Server) safely collects the work results of collaboration participants.

[![SYNAPSE Harvest Demo](https://img.youtube.com/vi/ctQZHE7ZZ3A/0.jpg)](https://youtu.be/ctQZHE7ZZ3A)

Harvest does not aim for general bi-directional synchronization. The traditional Client ↔ Server ↔ Client architecture can cause ownership conflicts and state inconsistencies, leading to undefined behaviors.

To prevent this, Harvest adopts an **Architect-centric uni-directional collection model**.

```text
Client → Snapshot → Server → Archive
```

![Network Attached File](assets/network/network_attached_file.png)
Files from clients connected to the network are displayed directly on the Synapse screen, enabling logic verification.

![Harvest](assets/network/harvest.png)
Among the files from connected clients, only verified files can be "harvested" and saved to the server.

The goal of Harvest is not code integration, but **safe collection and preservation**.

### How It Works

#### Visibility-Based Harvest

Harvest does not collect the entire project indiscriminately.

The Architect selectively collects only from client layers with active visibility on the canvas, and can manually select files to copy via the UI.

This minimizes unnecessary data influx and repository pollution.

#### Client Isolation

Collected files are not merged into a single shared folder.

Each client is assigned an independent User Root, and their harvest results are kept in isolated user-specific Harvest spaces.

```text
.synapse/
└─ clients/
   ├─ userA/
   │  └─ harvest/
   └─ userB/
      └─ harvest/
```

This structure guarantees:

* Traceable ownership
* Safe diffing
* Independent deletion
* Prevention of overwrite collisions

#### Harvest Lock

While Harvest is in progress, a LOCK state is applied to the target clients.

A warning overlay appears on the clients' screens indicating that Harvest is underway, minimizing potential state changes during the collection.

Harvest Lock is a safeguard to support data integrity, aiming to maintain a deterministic state during the collection process.

### Directory Layout

```text
.synapse/
└─ clients/
   ├─ {username}/
   │  ├─ harvest/
   │  ├─ metadata.json
   │  ├─ snapshots/
   │  └─ cache/
   └─ ...
```

#### harvest/

Stores the actually collected source code while maintaining its original structure.

#### metadata.json

Stores session information, client identifiers, and collaboration metadata.

#### snapshots/

A history and backup layer intended for future versions.

#### cache/

Buffer space for remote file viewing and temporary data processing.

### Safety Guarantees

#### File Collision Protection

Even if files share the same name, they will not conflict or overwrite each other because each user's storage space is isolated.

#### Path Traversal Protection

Attempts to escape paths, such as parent directory access (`../`), are blocked on the server side.

#### Type-Safe Result Processing

Harvest result data is processed through explicit type structures, preventing data loss caused by runtime key mismatches.

### Harvest Is Not Sync

Harvest is a feature for collecting and preserving data.

It does not perform auto-merging, auto-overwriting, or conflict resolution.

Code integration is executed manually through the Architect's review and judgment; automated synchronization is beyond the scope of Harvest.

---

## 🔍 Verify (Architecture Logic Report)

Verify is the Architect's real-time diagnostic system for inspecting the health of the architecture graph — including **all currently connected remote clients**.

> ⚠️ **Scope**: Verify analyzes not only the Architect's local project graph, but also the architecture graphs pushed by connected collaboration clients. Any client whose layer is visible on the canvas is included in the diagnostic scope.

### Verify Menu Items

#### Evidence-Backed Report Generation

SYNAPSE reports are built from structural observations and traceable evidence, not from unsupported architectural assumptions.

The report pipeline follows an explicit evidence contract:

**Question → Required Vocabulary → Allowed Evidence → Supporting Pattern → Supporting Metric → Claim**

Each stage has a defined responsibility:

- **Question:** Defines the architectural question being investigated.
- **Required Vocabulary:** Defines the concepts needed to express the observation.
- **Allowed Evidence:** Restricts the evidence that may support the result.
- **Supporting Pattern:** Defines the structural pattern being evaluated.
- **Supporting Metric:** Provides measurable support for the pattern result.
- **Claim:** Presents only the conclusion supported by the available evidence.

A detected structure is not automatically an architectural defect. High connectivity, centrality, or dependency concentration alone does not establish that a component is incorrectly designed.

SYNAPSE distinguishes observed structure from interpretation. When evidence is insufficient, the report should preserve that limitation rather than infer intent or prescribe a corrective action.

#### Report Responsibilities

- **Virtual Debug:** Trace structural observations, validation results, and their supporting evidence.
- **Architect:** Help experienced engineers understand system structure, important nodes, boundaries, and dependency relationships.
- **Onboarding:** Help new contributors explore architecture exploration candidates (static dependency roots with zero observed incoming dependencies) and major structural areas, subject to the evidence available. These candidates do not guarantee runtime execution entry points or an optimal code reading order.

Reports present validated results from the analysis pipeline. Detailed evidence should remain available for inspection so that readers can trace a reported conclusion back to its supporting observations and metrics.

#### Analysis Scope Exclusions (`scopeExclusions`)

You can declare **scope exclusions** to keep third-party libraries (`thirdparty/**`), vendored directories, tests (`tests/**`), or generated code out of report candidate rankings (O2 / A1 / E2).

- **Difference from Blacklist:** `SYNAPSE: Toggle Blacklist` hides nodes from the graph itself, whereas `scopeExclusions` leaves the immutable SSoT (`project_state.json`) and measurement graph intact and excludes matched paths **only during report candidate eligibility**. Excluded counts and eligible totals are recorded transparently in each report header (`Declared Scope Exclusions` and `Scope Exclusion Accounting`).

**Option 1: VS Code Explorer Right-Click Toggle (Recommended)**
1. In the VS Code Explorer, right-click any folder or file (multi-select supported).
2. Select **`SYNAPSE: Toggle Analysis Scope Exclusion`**.
   - Folders are automatically normalized to `<folder>/**` (e.g., `tests` → `tests/**`), and files are toggled by their relative path in `synapse.config.json` (`scopeExclusions`).
   - If `synapse.config.json` does not exist, a minimal config file is created automatically; existing keys (such as `blacklist`) are preserved untouched.
3. Re-run reports from the **Verify** menu (`Simulation Debug`, `Architecture Report`, `Onboarding Report`) to apply the updated scope.

**Option 2: Edit `synapse.config.json` Directly**
```json
{
  "scopeExclusions": [
    "thirdparty/**",
    "tests/**"
  ]
}
```
- **Configuration Priority (First-Win, No Merge):** CLI flag > `SYNAPSE_SCOPE_EXCLUSIONS` env var > `.vscode/settings.json` (`"synapse.analysis.scopeExclusions"`, JSONC supported) > `synapse.config.json`.
- **Pattern Rules:** Use workspace-relative forward-slash paths. Exclude directories with `tests/**` rather than a trailing slash (`tests/` and `/tests` are rejected as `INVALID_PATTERN`).

### 📝 Report Samples (v0.3.34.73)

| Project | Architect Report | Onboarding Report | Simulation Debug | Evidence Viewer |
|---------|------------------|-------------------|------------------|-----------------|
| **Godot** | [Link](./assets/v0.3.34.73.fix1/godot/ARCHITECT_REPORT.md) | [Link](./assets/v0.3.34.73.fix1/godot/ONBOARDING_REPORT.md) | [Link](./assets/v0.3.34.73.fix1/godot/SIMULATION_DEBUG.md) | [Link](./assets/v0.3.34.73.fix1/godot/EVIDENCE_VIEWER.html) |
| **AntennaPod** | [Link](./assets/v0.3.34.73.fix1/antenapod/ARCHITECT_REPORT.md) | [Link](./assets/v0.3.34.73.fix1/antenapod/ONBOARDING_REPORT.md) | [Link](./assets/v0.3.34.73.fix1/antenapod/SIMULATION_DEBUG.md) | [Link](./assets/v0.3.34.73.fix1/antenapod/EVIDENCE_VIEWER.html) |
| **VSCode** | [Link](./assets/v0.3.34.73.fix1/vscode/ARCHITECT_REPORT.md) | [Link](./assets/v0.3.34.73.fix1/vscode/ONBOARDING_REPORT.md) | [Link](./assets/v0.3.34.73.fix1/vscode/SIMULATION_DEBUG.md) | [Link](./assets/v0.3.34.73.fix1/vscode/EVIDENCE_VIEWER.html) |

#### 💎 Det Bootstrap (v0.2.28: Determinism Bootstrap)
Runs the Determinism Bootstrap sequence. Resets internal state checksums and re-establishes a deterministic baseline for the current architecture snapshot. Used to eliminate accumulated non-determinism from repeated edits.

#### 🔄 Deep Re-Scan
Performs a complete re-scan of the entire project directory from scratch. All previously cached graph data is discarded, and the full file-to-node pipeline is re-executed. Use when the graph has drifted from the actual file system state.

### Inference Pressure

The Verify system calculates **Inference Pressure** as a baseline structural metric:

Pressure = `criticalIssues / totalAnalyzedNodes × 100`

> ℹ️ **Verification Scope**: Currently validated on specific open-source architectures (VSCode, Godot, AntennaPod, PostgreSQL, Linux Kernel) up to ~100k nodes. Inference Pressure serves as a relative calculation index within this validated scope, not a universal or scale-invariant health guarantee for all ecosystems.

---

## 🏗️ Architecture

SYNAPSE consists of the following layers:
- **Scanner**: Deep semantic multi-lang analyzer.
- **Graph Engine**: Deterministic, immutable state machine.
- **Visualization Layer**: Hybrid 2D Canvas & 3D WebGL accelerated rendering.
- **AI Merge Logic**: Intelligent resolution of ghost references and active files.

> **⚠️ Troubleshooting: Canvas Blank / Nodes Disappearing on `Accel ON`**  
> If nodes and edges disappear when WebGL Acceleration is enabled, your environment may be restricting GPU context creation.  
> **Fix**: Open your IDE's `argv.json` (e.g., `~/.antigravity-ide/argv.json` or VSCode equivalent), set `"disable-hardware-acceleration": false,` and restart the IDE.

---

## 🧠 Philosophy

**"What you see is the logic of LLM"**

SYNAPSE was created to overcome the limitations of code-centric development. It bridges the gap between Large Language Model (LLM) reasoning and physical code architecture, transforming abstract logic into an interactive, high-performance node-edge network.

---

## 📜 Revision History

| Version | Release Date | Description |
| :---: | :---: | :--- |
| **v0.3.34.78** | 2026-12-29 | **Graph Coverage Recovery, Canonical Analysis Input (P0), Independent Worker Bundle & Source Map-Free Local Release**: Completed Track A Graph Coverage audit and removed the `300K` Streaming Prune / `150K` Final Cap in `EdgeBuilder.ts` (`734,682` raw edges on Linux Kernel `7.2-rc3`), integrating Wave A/B/C-1, P0 Graph Coverage instrumentation, P1-1 `RenderProjectionBuilder`, and Persistence C/A/S5-B. Introduced **P0 Canonical Analysis Input** (`CanonicalAnalysisInputBuilder.ts` + 10 core/UI/test files): bypassed Canvas/WebView graph state to consume immutable `project_state.json` directly with deep-copy normalization (`canonicalHashVersion: 2`), mutually exclusive 5-set Edge ID accounting (`unexplainedDrop = 0`), 3-state (`EMPTY`/`VALID`/`CORRUPT`) Selection Ledger Fail-Closed protection (`46/46` mutation sites), `schemaVersion: 2` lineage (`Run ID`, `SSoT SHA-256`, `Snapshot SHA-256`), and unified A1/Boundary population restoring Linux `A1 SystemCore` from `0 → 88` without relaxing Gate 4. Enforced frozen-snapshot immutability in `EntryPointDetector.ts` (Direction A; Cached=Cacheless `6/6` parity) and quarantined 3 zero-byte shadowing files (`npx tsc --noEmit` `0` errors; `npm run test:unit` `20/20` suites, `195/195` tests PASS). Resolved `ValidationEngine` Worker path mismatch by adding a 3rd independent Webpack compiler (`dist/validation/ValidationEngine.js`, `W-1~W-3C`), and applied M1 Source Map exclusion (`**/*.js.map`, `!node_modules/protobufjs/**/!(*.js.map)`) removing all `525` `.js.map` files from the VSIX (`15.48 MiB → 6.61 MiB`, `877` entries, SHA `d6387283...`, local `dist/` `.map` preserved). Verified end-to-end on Linux Kernel `7.2-rc3` (`LD-3 ALL PASS`: kernel-level 3-axis Worker proof, `18/18` parity vs IB-3B-2 Run 8, `319.93s ≤ 600s`, Peak RSS `4,353 MiB`) and deployed locally to the default VS Code profile (`LD-4.1~4.4 PASS`, `876` files, `0` `.map`) with manual real-world verification on both Linux Kernel `7.2-rc3` (100% parity with LD-3, `0` errors) and a fresh-bootstrap Godot `godot-master` baseline (`9,892` nodes / `66,907` edges, `5/5` Mandatory Sanity Checks PASS, A1 Top 5 = `core`/`scene`/`modules`/`editor`/`servers/rendering`, `16s` bootstrap / `8s` Virtual Debug, `0` errors).<br>**Current Limitations & Deferred to `v0.3.34.79`**: (1) External/Marketplace distribution remains `NOT APPROVED` (`package.json` `"version": "0.3.34"` unchanged); automated default-profile LD-4.5 paused on Workspace Trust `Restricted Mode` (`PAUSED_FOR_WORKSPACE_TRUST`) and LD-4.6 was not re-run in LD-4 (relies on frozen LD-3 evidence + manual verification). (2) Memory optimizations `I-01`/`I-02`/`I-03`/`I-06` (`DataPipeline.ts`/`FileScanner.ts`) and `ReportProjection` remain `OFF` by default (`NOT APPROVED` for activation); Stage D-1 Linux remains unexecuted (`0` runs). (3) Track B (O2 entry-point inversion — Godot `main/main.cpp` `inDegree=12` / Linux `init/main.c`), Track D (Windows path & `specs`/`__tests__` harness), Track C (Boundary auxiliary detectors), P1 (`ReferenceResolver` multi-include priority), P2 (`EVIDENCE_VIEWER.html` pagination/search — currently `11,279` cards / `7.05 MB` on Linux — & Coverage header), Onboarding duplicate `architect` bundle regeneration (`49s` overhead on Linux), `temp_target_state.json` cleanup (`226 MB` Linux / `29 MB` Godot), verbose debug logs (`94.5K` lines on Linux), and legacy `[VP-01/03/06]` comparator alignment are deferred to `v0.3.34.79`. |
| **v0.3.34.77** | 2026-12-03 | **Report Trustworthiness, G2 Core & Isolation Semantics, Deterministic Ordering, and Trace/Brandes Optimization**: Completed Milestone `v0.3.34.77` across four axes. **Axis C (`U6` — `CLOSED WITH RECORDED EXCEPTIONS`)**: Added `SimulationIntegrityContract` and `CurrentRunMeta` guards to block stale-evidence reuse, prevented filtered-graph fallback for `O2`/`A5`/`A1` when raw `project_state.json` is unavailable (`PROJECT_SNAPSHOT_UNAVAILABLE`), and aligned `E2` wording (`STATIC_COMPLEXITY_SCAN`) with non-claim disclosures. **Axis A (System Core ① & Isolation ③ — `CLOSED`)**: Introduced Unit 1~3 contracts (`AxisASemanticsContract`, `AxisANodeClassificationContract`, `AxisASplitLineageContract`) and `AxisAContractBridge`, fixed `Filter B` (`PlatformHeaderPolicy`) and `DirectoryTreeBuilder` (`P5-05`), updated `SystemCoreDetector` to G2-wide lexicographic ranking (`dependentUnitCount DESC → dependentFileCount DESC → inboundEdges DESC → displayId UTF-16 ASC`, `P90`, no G1 fallback), and updated `BoundaryPatternDetector` to `isolationRatio` thresholds `(0.75, 0.45)`, eliminating `High < 0.75` contradictions (`170 → 0` across `5/5` real projects). **Axis B (A2/A3 Ordering ② & A5 `topNode` ⑥ — ② `CLOSED` / ⑥ `CLOSED WITH PERFORMANCE CAVEAT`)**: Enforced deterministic A2 (`dependencyCount DESC → targetId UTF-16 ASC`) and A3 (`(internalEdges + externalEdges) DESC → members DESC → isolationRatio DESC → targetId UTF-16 ASC`) sorting, synchronized A1/A3 `ReportContract` and `FindingReportAdapter` MD/HTML output, and exposed raw node ID `topNode` in `ClusterAggregator` and `ArchitecturalChokepointDetector` (verified on `AntennaPod` and `PostgreSQL`). **Axis D (Track D-1 Trace & D-2 Brandes/Dedup — `CLOSED`)**: Removed unused `RiskClassifier` legacy path in `InsightEngine`, excluded `SafeRefactoringZoneDetector` from `DiagnosticTracer` while preserving `ZERO_IN_DEGREE_NODE` (`51,439` findings) and `ReportConsume` lineage, switched `DiagnosticTracer.dump()` to Compact JSON with `finally` buffer reset, removed duplicate Boundary/Chokepoint execution in `buildSimulationInsight` (`-359` duplicate findings; Linux `diagnostic_trace.json` `478.2 MB / 1,794,983 events → 181.7 KB / 901 events`), and pre-allocated `BetweennessProvider` buffers (`===` strict oracle `0` mismatches across `AntennaPod` `640`, `PostgreSQL` `2,747`, and `Linux Kernel` `70,372` nodes). Verified with `npx tsc --noEmit` (`0` errors) and `npx jest --runInBand --silent` (`14/14` suites, `133/133` tests PASS).<br>**Scope & Known Limitations**: `Gate 4 = INVALID` and `P5-04a = ACCEPTED WITH CAVEAT` retained; A5 real-graph checks on `Godot`, `VS Code`, and `Linux Kernel` recorded as `NOT RUN — PERFORMANCE LIMIT` (`rawNodes > 5,000` cutoff); overall end-to-end report pipeline speedup multiplier remains `UNVERIFIED`; `package.json` `"version": "0.3.34"` unchanged and VSIX/release excluded (`NOT AUTHORIZED`). |
| **v0.3.34.76** | 2026-11-28 | **O2 Semantic Alignment (`Static Dependency Roots` / `Architecture Exploration Candidates`)**: Aligned Onboarding report wording and evidence descriptions with what O2 actually detects (`inDegree === 0 && outDegree > 0`) without changing the detection algorithm, SSoT (`project_state.json`), or graph data. Updated `FindingReportAdapter.ts` (O2 heading to `O2 — Architecture Exploration Candidates (Static Dependency Roots)`, Finding lead, and explicit Non-Claim `> Note:` disclaiming runtime execution entry point and optimal reading order guarantees while preserving `onboarding.entry_points`), `ReportContract.ts` (O2 `interpretationGuide`), and `EntryPointDetector.ts` (aligned `DEPENDENCY_ROOT` evidence `description` while preserving legacy `type: "EXECUTION_METRIC"` for schema compatibility). Passed isolated Phase 5 verification (with recorded harness execution exceptions: `tsc --noEmit`, `6/6` unit suites / `40/40` tests, `ScopeResolver` checks, and Godot/VSCode Before/After diff parity) and direct + cross-review report checks across 5 real-world codebases (Godot, AntennaPod, PostgreSQL, VS Code, Linux Kernel).<br>**Scope & Known Limitations**: Runtime execution entry point detection remains out of scope (candidate for future `E3`); Phase D-2 Policy C remains `DEFERRED — SEMANTIC REVIEW REQUIRED`; raw JSON evidence retains `type: "EXECUTION_METRIC"` for backward compatibility. |
| **v0.3.34.75** | 2026-11-28 | **Declared Scope Exclusions, SSoT Separation & Atomic Re-Bootstrap, IDE Report UX & Stabilization**: Introduced `ScopeResolver` (`CLI > ENV > .vscode/settings.json (JSONC) > synapse.config.json`) to exclude declared paths (e.g., `thirdparty/**`, `tests/**`) at Tier 3 Candidate Eligibility (O2/A1/E2) without mutating `project_state.json` or the measurement graph, complete with transparent `Declared Scope Exclusions` / `Scope Exclusion Accounting` report headers and Partial-Match status rendering. Added VS Code Explorer right-click **`SYNAPSE: Toggle Analysis Scope Exclusion`** (single & multi-select, automatic `<folder>/**` normalization, preserving existing `synapse.config.json` keys). Separated canvas layout (`LayoutStorage` / `layout.json`) and user edits (`UserGraphStorage` / `user_graph.json`) from immutable SSoT, eliminated `CanvasPanel` Re-Bootstrap double-write/pre-reset to enforce single SSoT write ownership in `BootstrapEngine`, and implemented `atomicSaveProjectState()` on `liteBootstrap()` with pre-guards on 7 user edit handlers. Resolved root-relative `tests/...` test-role bypass in `NodeBuilder`, gated `diagnostic_log.txt` output behind `SYNAPSE_WRITE_DIAGNOSTIC_LOG=1` (opt-in OFF by default), normalized Full Jest (`6/6` suites, `40/40` tests PASS), fixed `workspaceRoot` propagation for Onboarding/Architect reports, exposed silent `VirtualDebugger` report errors, and added `withProgress` notifications with two-layer double-click guards across all report buttons.<br>**Known Report Limitations**: In C/C++ projects, O2 entry-point detection can invert ranking because actual root files (`main.cpp`) receive internal call edges (`inDegree > 0`), whereas leaf implementation files retain `inDegree = 0` (Phase D-2 Policy C review deferred as `DEFERRED — SEMANTIC REVIEW REQUIRED`; O2 remains fixed as `STATIC DEPENDENCY ROOT`). |
| **v0.3.34.74** | 2026-11-11 | **Build Asset Isolation, Rust Crate Resolution & Report Quality Refinements**: Enforced strict build & packaging asset isolation ($V_{\text{build}} \cap V_{\text{app}} = \varnothing$) in NodeBuilder, eliminating build-script leakage into runtime graphs. Added native Rust workspace/local crate reference resolution in ReferenceResolver, reducing false ghosts across multi-crate Rust projects. Refined architecture reports (O2/A1/E2): eliminated redundant O2 file extensions in section titles, applied dynamic P90 ceiling cutoff (`ceil(0.1 * N)`) to A1 & E2 rankings, removed non-deterministic rank-slice descriptions in favor of factual criteria, and enforced 3-decimal float precision in Markdown tables. Resolved virtual-node identity mismatch (`Node.id === Node.filePath`).<br>**Known Report Limitations**: (1) Root-level test directories without leading slashes (e.g., `tests/...`) bypass the test component filter in NodeBuilder; (2) Third-party and vendored code lacking an explicit scope boundary declaration still surface in top-level candidates; (3) In C/C++ projects, O2 entry-point detection can invert ranking because actual root files (`main.cpp`) receive internal call edges (`inDegree > 0`), whereas leaf implementation files retain `inDegree = 0`. |
| [**v0.3.34.73.fix1**](https://github.com/dogsinatas29/SYNAPSE/releases/tag/v0.3.34.73.fix1) | 2026-10-10 | **Infinite Bootstrap Fix & UX Expansion**: Resolved EROFS infinite loop during mock node creation. Added `.inc`, `.inl`, `.hh` scanner support properly restoring 593 ghosts. Increased cluster dragging hit-box padding proportional to camera zoom. |
| [**v0.3.34.73**](https://github.com/dogsinatas29/SYNAPSE/releases/tag/v0.3.34.73) | 2026-10-09 | **Resolver Trace Instrumentation**: Implemented P1 trace generation feature that records the entire internal reference resolution process by success/failure facts (`targetPathExists`, `targetNodeExists`, `resolverMatched`, `edgeCreated`). |
| **v0.3.34.72** | 2026-10-09 | **Interpretability & Onboarding Quality Upgrade**: Executed product pivot including the removal of Executive reports and the completion of core values (O2, A2) to achieve the goal of 'Evidence-backed structural exploration'. |
| **v0.3.34.41** | 2026-09-07 | **Validation Engine Completion & Provenance Tracking**: Upgraded from static analysis to a Level 3.5 Validation Engine that simulates structural collapse. Completely separated Claim and Study ownership by introducing `supportingStudyIds` to `ValidationClaim`. Rebuilt the Executive Report to only render mathematically proven `SUPPORTED` claims rather than guessing based on rules. Established the "Validation Engine proves, Report Builder renders" architecture philosophy. Deferred the Level 4 Decision Engine (P4) to address critical cross-project replication flaws (VSCode over-fitting) and prioritize testing against NestJS, AntennaPod, and Linux Kernel architectures. |
| **v0.3.34.40** | 2026-08-30 | **Separation of Complexity & Control Rankings**: Split the architecture analysis into Report A (Complexity) and Report B (Control). Advanced the InsightEngine to calculate dependency centralization (Fan-In / `inboundEdges`) to uncover system dominators (`arch/arm`, `drivers/acpi`, `block`) vs mere complex hubs (`i915`). Solidified boundary promotion thresholds by auditing candidate rejections. |
| **v0.3.34.31** | 2026-08-24 | **Semantic Hub Recognition & Wrapper Resurrection Fix**: Advanced the Semantic Engine to properly distinguish between high fan-out structural defects and intended architectural hubs. Massive core modules (e.g., `src/vs` in VSCode, `core`/`scene`/`servers/rendering` in Godot) are now correctly classified as `[INFO] INTENDED_HUB` instead of `[CRITICAL] STRUCTURAL_DEFECT`. Fixed the "Wrapper Resurrection" bug where `RootCauseAggregator` artificially recreated wrapper hubs (like `extensions/copilot`) that were intentionally split by `BoundaryGraphBuilder`. Added `splitWrappers` tracking, `EvidenceType.WRAPPER_NODE` emission, and dynamic depth drill-down (up to depth 5) to ensure aggregator groupings respect semantic boundaries. Validated successfully against VSCode and Godot architectures. |
| **v0.3.34.24** | 2026-08-20 | **Architecture State Model — Graph → State Graph**: Redefined `UNKNOWN` from a classification failure to a **State Machine Completeness problem** (`UNKNOWN = Transition Missing`). Introduced a complete FSM-based state model: `LifecycleState` (DISCOVERED→CLASSIFIED, one-way), `HealthState` (UNCLUSTERED / UNCLASSIFIED / CORRUPTED), `ViewState` (VISIBLE / OUT_OF_SCOPE, view-scope only, not node state), `ReferenceState` (RESOLVED / GHOST, edge-scoped), `FSMCompleteness` (KNOWN / INCOMPLETE / INVALID, separated from NodeState as a validation result). `NodeState` aggregates three axes as a single object. Implemented `AnomalyCollector` — a pure state classifier with no architecture pattern inference. Injected into `ValidationEngine.analyzeState()` (try/catch, non-breaking). Added Section 8 `Architecture State Report` to every ASR output with FSM Completeness table and Health/View/Reference anomaly breakdown. `UNCLASSIFIED` designated as Soft Anomaly (role ontology gap, not FSM violation). Verified on AntennaPod (839 nodes), VSCode Main (12,373 nodes), Linux Kernel 7.2-rc3 (70,089 nodes): FSM ✅ PASS, `AGGREGATE_unknown = 0` on all three. First milestone on the roadmap: Static Graph → State Graph → Transition Record → Simulation Engine. |
| **v0.3.34.23** | 2026-08-19 | **Architecture IR Builder — Q4 Extension Point Engine**: Established a multi-stage Candidate → Evidence → Promotion pipeline to discover structural extension axes from `IMPLEMENTS`/`EXTENDS` edges. Rewrote `JavaScanner` and `KotlinScanner` regex to handle multi-line mixed inheritance declarations, recovering `EXTENDS: 174` and `IMPLEMENTS: 98` edges on AntennaPod. Fixed a critical Webpack class-mangling bug in `ScannerRegistry` (switched dedup from name-string to constructor-reference equality), preventing all scanners after the first from being silently rejected. Added `FileScanner` auto-registration to permanently block legacy `parseJava()` fallback. Fixed `answer.findings` → `answer.items` field mismatch that caused Q4 to always output empty results. Added `isFrameworkType()` to filter Android/Java SDK noise from extension point candidates. Validated full pipeline on AntennaPod: `PodcastSearcher`, `Playable`, `SwipeAction` confirmed as extension points. Traced `AGGREGATE_unknown` root cause: `nodeFound: false` = View Scope mismatch, not a classification bug — introduces `AGGREGATE_out_of_scope` distinction, laying groundwork for v0.3.34.24 Node Lifecycle FSM. |
| **v0.3.34.19b** | 2026-08-13 | **Subgraph Isolation Fix**: Fixed evidence/impact pipeline contamination when analyzing a selected cluster. `AGGREGATE_*` nodes (VirtualDebugger's collapsed-external-cluster placeholders) were passing through `intentEdges` into `impactMap`, `consumers`, `ghostEvidence`, and `boundaryEvidence`, causing external paths (`extensions/*`, `cli/*`) to pollute workbench-scoped reports. Added a single `startsWith('AGGREGATE_')` guard at 4 sites in `ValidationEngine.ts`. After fix: coupling breakdown shows `vs (43.9%) > extensions (42%)` instead of mirroring global stats — confirming true subgraph isolation. |
| **v0.3.34.19a** | 2026-08-12 | **Cost Projection Root Cause Fix & Collapse State Model**: Fixed the root cause of `Files Affected = 100` — `ValidationEngine` never populated the `consumers` field on candidate objects, causing the reporter to always fall back to the Top N cutoff (100). Added `?? 0` null guards to prevent raw `undefined` output. Replaced the broken `_preCollapseState` hotfix with a clean `collapsed` / `forcedCollapsed` two-field model so ancestor collapse no longer overwrites user-intent fold state, and parent expand no longer force-opens grandchild clusters. |
| **v0.3.34.19** | 2026-08-12 | **Auditor Verification Layer & Report Reliability**: Physically verified TEST_ARTIFACT penalty pipeline via RAW Top 20 dump log — `vscode-test-resolver` dropped from #14 raw to outside Top 10. Fixed Top50==Top100 aggregation bug by dynamically scaling `bfsLimit` to 200. Added `UI_COMPONENT` and `DOMAIN_SERVICE` classification rules, eliminating mass UNKNOWN labels. Fixed Cost Projection always returning 0/0/0/0 for healthy codebases by falling back to `topImpactFiles`. Fixed Auditor execution order so TEST_ARTIFACT penalty runs before sort. |
| **v0.3.34.17** | 2026-08-09 | **ASR 3.0 (Architecture Scan Report) Stabilization & Data Reliability**: Transitioned from subjective "Diagnosis Reasoner" to fact-based MRI scans (Scan > Diagnosis). Overhauled layout into a 6-stage logical flow. Fixed critical Impact Files slicing flaw to correctly aggregate all external edges. Restored `isGhost` metadata reliability. Replaced absolute file path dependencies for Webview URIs. |
| **v0.3.33.1_fix2** | 2026-07-20 | **Layout Engine Sovereignity & Extreme Scale Profiling**: Completely decoupled the Layout Engine from the Visibility State by removing `cluster.collapsed` constraints from the physics packer, preventing massive bounding box overlaps. Eliminated O(N*C) bottlenecks in `drawClusters` and `aggregateEdges`, reducing rendering preparation time from 1,830ms to 5ms (366x faster). Successfully tested against extreme mono-repo scales including **VSCODE-main** and **Linux Kernel 72 rc3**. |
| **v0.3.33.1_fix** | 2026-07-16 | **Render Virtualization & Pipeline Repair**: Removed the hardcoded edge limit (50k) that silently aborted the rendering pipeline for massive mono-repos like VSCode-main. Restored the 'LINES (No Badges)' edge visibility mode. Integrated precise telemetry probes into the WebGL/Canvas2D pipeline to trace culling and LOD bottlenecks. Resolved Cluster Bloating issues by excising padding from empty directories and properly propagating `collapsed` state bounds logic to the BottomUp packer. |
| **v0.3.33.1** | 2026-07-15 | **Aesthetics & LOD Optimization**: Fixed "Roots Only" cluster visibility bug to properly identify depth-1 Continents as roots, allowing them to be expanded correctly so their contents are visible rather than collapsing into missing blocks. Implemented 3-level Edge LOD (FULL/CLUSTER/NONE) to eliminate premature edge-culling on massive mono-repos. Refactored trackpad zoom logic with non-linear DeltaY sensitivity to fix hypersensitive "microscope" scrolling. |
| **v0.3.33** | 2026-07-14 | **Cluster Hierarchy & Dragging Overhaul**: Completely refactored cluster interactions and visibility control. Replaced isolated node-dragging with a unified cluster-dragging model that recursively moves all child clusters and their nodes. Upgraded Cluster Visibility panel with 3 new quick-action buttons (`Collapse All`, `Roots Only`, `Expand All`) for rapid LOD management. Implemented depth-based priority for hit detection (`getClusterHeaderAt`) to ensure reliable parent cluster selection, even in deeply nested paths. |
| **v0.3.32.4** | 2026-07-05 | **UX & Visibility Improvements**: Added recursive node counting and cascade toggling to the Cluster Visibility panel. Fixed real-time coordinate tracking for the REVEAL feature, completely isolated remote client namespaces with `👤 [username]` labels, and patched a major memory leak during State Reset. |
| **v0.3.32.1** | 2026-06-27 | **Cross-Network Trace & Semantic Flowchart**: Improved flowchart rendering quality (single-pass Barycenter ordering, red dotted back-edges). Implemented `[SYNAPSE_NETWORK_LINK]` macro for cross-project dependency parsing bypassing language syntax limits. Fixed IFF logic for remote client nodes and proved distributed DAG merging via Harvest. |
| **v0.3.32.2** | 2026-06-29 | **File Deletion Sync & Architecture Physics Fixes**: Fixed manual node deletion sync bug, safely handling absolute vs relative paths. Expanded `EXTERNAL_PACKAGES` to recognize 100+ standard frameworks across 7 languages, eliminating false ghost nodes. Enhanced regex to properly resolve `[SYNAPSE_NETWORK_LINK]` cross-workspace dependencies and cluster remote ghosts into `cluster_ghost_network_remote`. Fixed root-level files infinite layout collapse by injecting a dynamic `📁 Root` cluster to force global physics packing. Resolved false-positive JSON serialization errors for workspace states. |
| **v0.3.32.1** | 2026-06-27 | **Cross-Project Trace & Semantic Flow Layout**: Upgraded Flow View to Semantic Flow Layout with single-pass Barycenter Ordering, drastically reducing edge crossings. Visualized back-edges in red dashed lines. Introduced `[SYNAPSE_NETWORK_LINK]` for universal language-agnostic cross-network dependency parsing. Fixed client node mirroring (IFF logic) to distinguish local vs remote client nodes. Proved distributed architecture collaboration via Harvest DAG merge within Flow View. |
| **v0.3.32** | 2026-06-26 | **Collaboration Flow Visibility**: Fixed ghost filter collision that made 100% of client-contributed nodes invisible in Flow View. Client nodes now bypass `!isGhost` filter, controlled by `_isClientLayerVisible()` toggle. Fixed `reasons` ReferenceError that silently crashed `buildFlow()` when client nodes were present. Unified client node detection filters across debug/survival/flow logic. Contribution Entity Graph Phase 0 validated: `(filePath, userId)` confirmed as canonical identity. |
| **v0.3.31** | 2026-06-25 | **Diagnostics Stabilization & Observability**: Fixed false-positive Necrosis from `doc`/`file`/`folder` nodes. Normalized Pressure calculation to `criticalIssues / totalNodes`. Excluded Ghost Cluster (`cluster_ghosts`, `doc_shelf`) from dependency hints. Added `clientTimestamp`-based Stale opacity visualization (Active/Stale/Offline). Tooltip now shows `"[username] Updated Xm ago"`. Soft Disconnect with 15-minute cache retention for post-crash debugging. |
| **v0.3.30.2** | 2026-06-25 | **Security Hardening & Harvest Stabilization**: Verified 6 critical attack vectors (Path Traversal, Auth Bypass, SSE Contamination, Lock Bypass, Sandbox Escape, Client Spoofing). Fixed port binding conflict & 403 Auth error on Admin UI. Implemented backward compatibility for legacy array-formatted `accounts.json` and `synapse_history.json` to prevent `unshift` crash during Harvest. |
| **v0.3.30** | 2026-06-22 | **Harvest-Based Collaboration Model**: Major architecture upgrade introducing session management, secure SSH transport, and remote projection layers. Full integration of Harvest Engine and Identity permissions. |
| **v0.3.29** | 2026-06-06 | **Cluster Overlap Resolution & External Layer Fix**: Implemented Initial Spread (circular layout via FNV-1a hash) + Cluster Push-Apart engine (Mass-weighted AABB push-apart) to resolve cluster/node overlapping. Fixed External Ghosts cluster box not showing when External layer is ON. Reduced Align Architecture cluster expansion by 50% (roleOffsets halved). |
| **v0.3.27** | 2026-05-28 | **Data Sync Resilience & Layer Sovereignty**: Resolved critical data synchronization bugs causing phantom edge disappearances (`Edges: 0`). Ensured UI layer separation logic properly isolates scanned folders and custom groupings without structural damage. |
| **v0.3.26** | 2026-05-26 | **2D Edge Validation Patch**: Fixed a bug where solid edges would silently fail to render in 2D mode due to invalid dash array fallback `[0, 0]` not supported by HTML5 Canvas API context. |
| **v0.3.25** | 2026-05-25 | **Cluster-Aware Local Alignment**: Refactored the layout alignment physics so that nodes align cleanly relative to their specific cluster's gravity center, preventing global coordinate collapses when arranging architecture. |
| **v0.3.24** | 2026-05-24 | **RULES.md Embedding & Bootstrap Hardening**: Embedded standard DTR (Dynamic Thought Routing) & Forced File Projection Rules deeply into the Bootstrap Engine, establishing security and design constraints by default upon initialization. |
| **v0.3.23** | 2026-05-02 | **Hybrid Blacklist & Intelligent Onboarding**: Implemented O(1) path-matching blacklist system. Added Explorer context menu for instant exclusion. Fixed webview layout collapse issues. |
| **v0.3.22.11** | 2026-04-22 | **Interaction Stability & Coordinate Sovereignty**: Resolved node dragging jitter via Timestamp Guards and Position Persistence. Unified absolute coordinate system across SSoT layers. |22.11** | 2026-04-22 | **Interaction Stability & Coordinate Sovereignty**: Resolved node dragging jitter via Timestamp Guards and Position Persistence. Unified absolute coordinate system across SSoT layers. |
| **v0.3.22.10** | 2026-04-20 | **Rendering Parity & Identity Binding (SSoT)**: Full 2D/3D visual synchronization, and SSoT-based tooltip identity binding for 100% data consistency. |
| **v0.3.21** | 2026-04-18 | **Visual Consistency & Edge Bundling**: Full convention synchronization, Bezier flow consolidation, and Amnesia Guard for snapshot integrity. |
| **v0.3.20** | 2026-04-17 | **Rust Persistence & Engine Hardening**: Path-based IDs for Rust support, Velocity clamping for physics stability. |
| **v0.3.18** | 2026-04-17 | **Diagnostic Hint Engine**: Real-time architectural analysis (R1-R5), Zero-Unknown semantic labeling. |

[View Full History](REVISION_HISTORY.md)

## 📜 License & Author
Licensed under the [GNU General Public License v3.0](LICENSE).  
Created with 🧠 by [dogsinatas29](https://github.com/dogsinatas29)

