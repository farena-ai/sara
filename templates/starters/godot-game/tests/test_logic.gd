# Headless tests: godot --headless --path . --script res://tests/test_logic.gd
# Prints TAP (ok / not ok lines) and quits with 0 when everything passed.
extends SceneTree

var n := 0
var failed := 0

func check(name: String, ok: bool) -> void:
	n += 1
	if ok:
		print("ok %d - %s" % [n, name])
	else:
		failed += 1
		print("not ok %d - %s" % [n, name])

func _init() -> void:
	var Logic = load("res://logic.gd")
	check("points add up and never go below zero", Logic.add_points(10, 5) == 15 and Logic.add_points(3, -10) == 0)
	check("a level every 100 points", Logic.level_for(0) == 1 and Logic.level_for(250) == 3)
	check("the score line", Logic.score_line(120) == "Score: 120 (level 2)")
	print("1..%d" % n)
	quit(0 if failed == 0 else 1)
