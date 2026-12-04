# Notes for customising (for the assistant)

- Keep rules in `logic.gd` (static functions, no nodes) with a check in `tests/test_logic.gd`.
- Scenes are text (`.tscn`); keep node names the scripts use (`$Score`).
- New export targets go in `export_presets.cfg` (an export path inside the project, under `build/`).
- Exports run headless with a time limit and a CPU cap; they need Godot's export templates.
