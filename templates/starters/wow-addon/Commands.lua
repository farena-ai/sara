-- The slash command: /<addon name> hello | note <text> | list
local ADDON, ns = ...
local Core = ns.Core

local function handle(msg)
  local cmd, rest = tostring(msg or ""):match("^%s*(%S*)%s*(.-)%s*$")
  cmd = (cmd or ""):lower()
  local db = ns.db or Core.load(nil)
  if cmd == "note" then
    local note, why = Core.addNote(db, rest, GetTime())
    print(note and ("Saved: " .. note.text) or ("Nothing saved (" .. why .. ")."))
  elseif cmd == "list" then
    for i, n in ipairs(db.notes) do print(i .. ". " .. n.text) end
    if #db.notes == 0 then print("No notes yet.") end
  else
    print(Core.greeting(UnitName("player"), #db.notes))
  end
end
ns.handle = handle

local key = ADDON:upper():gsub("[^%w]", "")
_G["SLASH_" .. key .. "1"] = "/" .. ADDON:lower()
SlashCmdList[key] = handle
