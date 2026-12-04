# __PROJECT_NAME__

A small 2D game made with Godot 4.

- `project.godot`: the project; `main.tscn` and `main.gd`: the scene (space adds points).
- `logic.gd`: the rules as plain functions; `tests/test_logic.gd` tests them headless:
  `godot --headless --path . --script res://tests/test_logic.gd`.
- `export_presets.cfg`: exports for Linux, Windows and the web. The project's Build tab exports a preset
  headless on the server (Godot and its export templates of the same version must be installed there).

Open the folder in the Godot editor to change the scene.
