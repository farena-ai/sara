-- The addon's logic: plain functions on the addon's own table (ns.Core), so tests/run.lua checks them
-- outside the game with WoW API stand-ins. Nothing here is a global except the saved variables.
local ADDON, ns = ...
ns = ns or {}

local Core = {}
ns.Core = Core

Core.MAX_NOTES = 50

-- A fresh saved table, or the saved one with anything missing filled in.
function Core.load(saved)
  local db = type(saved) == "table" and saved or {}
  if type(db.notes) ~= "table" then db.notes = {} end
  db.version = 1
  return db
end

-- Adds a note (trimmed, not empty, at most 200 characters). Returns the note, or nil and why.
function Core.addNote(db, text, now)
  text = tostring(text or ""):gsub("%s+", " "):gsub("^ ", ""):gsub(" $", "")
  if text == "" then return nil, "empty" end
  if #text > 200 then text = text:sub(1, 200) end
  if #db.notes >= Core.MAX_NOTES then table.remove(db.notes, 1) end
  local note = { text = text, at = now or 0 }
  table.insert(db.notes, note)
  return note
end

-- "Hello, Alex! You have 2 notes."
function Core.greeting(name, count)
  local word = count == 1 and "note" or "notes"
  return string.format("Hello, %s! You have %d %s.", name or "friend", count or 0, word)
end

-- Loads the saved notes when the game has read them (ADDON_LOADED for this addon).
local frame = CreateFrame("Frame")
frame:RegisterEvent("ADDON_LOADED")
frame:SetScript("OnEvent", function(self, event, name)
  if event == "ADDON_LOADED" and name == ADDON then
    __PROJECT_IDENT__DB = Core.load(__PROJECT_IDENT__DB)
    ns.db = __PROJECT_IDENT__DB
    self:UnregisterEvent("ADDON_LOADED")
  end
end)
