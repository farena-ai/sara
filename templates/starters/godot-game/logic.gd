# The game's rules as plain functions (no nodes), so tests/test_logic.gd checks them headless.
extends RefCounted

const POINTS_PER_LEVEL := 100

static func add_points(score: int, points: int) -> int:
	return max(0, score + points)

static func level_for(score: int) -> int:
	return 1 + int(score / POINTS_PER_LEVEL)

static func score_line(score: int) -> String:
	return "Score: %d (level %d)" % [score, level_for(score)]
