# The scene: space adds points, the label shows the score and level.
extends Node2D

const Logic := preload("res://logic.gd")

var score := 0

func _ready() -> void:
	$Score.text = Logic.score_line(score)

func _unhandled_input(event: InputEvent) -> void:
	if event.is_action_pressed("ui_accept"):
		score = Logic.add_points(score, 10)
		$Score.text = Logic.score_line(score)
