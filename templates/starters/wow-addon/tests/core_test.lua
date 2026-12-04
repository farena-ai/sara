-- The addon's tests (tests/run.lua runs them). `env.ns` is the addon's table, `env.wow` the stand-ins.
return function(t, env)
  local Core = env.ns.Core

  t.test("notes are trimmed, empty ones refused, and the oldest drops past the limit", function()
    local db = Core.load(nil)
    t.eq(Core.addNote(db, "  Buy   arrows  ", 1).text, "Buy arrows")
    local none, why = Core.addNote(db, "   ")
    t.eq(none, nil)
    t.eq(why, "empty")
    for i = 1, Core.MAX_NOTES do Core.addNote(db, "note " .. i) end
    t.eq(#db.notes, Core.MAX_NOTES)
    t.eq(db.notes[1].text, "note 1", "the first note went")
  end)

  t.test("the greeting counts notes", function()
    t.eq(Core.greeting("Alex", 1), "Hello, Alex! You have 1 note.")
    t.eq(Core.greeting("Alex", 3), "Hello, Alex! You have 3 notes.")
  end)

  t.test("the saved notes load when the game loads the addon", function()
    env.wow.fire("ADDON_LOADED", env.addon)
    t.ok(env.ns.db and type(env.ns.db.notes) == "table", "the saved table is there")
  end)

  t.test("the slash command saves a note and says so", function()
    env.ns.handle("note Check the auction house")
    t.eq(env.wow.printed[#env.wow.printed], "Saved: Check the auction house")
    env.ns.handle("")
    t.ok(env.wow.printed[#env.wow.printed]:match("^Hello, Alex!"), "hello")
  end)
end
