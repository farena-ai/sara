-- Stand-ins for the parts of the WoW API the addon uses, so its code runs under plain Lua 5.1 (or
-- LuaJIT, like the game). Add what your addon calls. `wow.fire(event, ...)` sends an event to every
-- frame that registered it; `wow.printed` keeps what print() said.
local wow = { frames = {}, printed = {}, now = 0 }

function CreateFrame(kind, name)
  local f = { kind = kind, name = name, events = {}, scripts = {} }
  function f:RegisterEvent(e) self.events[e] = true end
  function f:UnregisterEvent(e) self.events[e] = nil end
  function f:SetScript(what, fn) self.scripts[what] = fn end
  function f:GetScript(what) return self.scripts[what] end
  table.insert(wow.frames, f)
  if name then _G[name] = f end
  return f
end

function wow.fire(event, ...)
  for _, f in ipairs(wow.frames) do
    if f.events[event] and f.scripts.OnEvent then f.scripts.OnEvent(f, event, ...) end
  end
end

SlashCmdList = {}
UIParent = CreateFrame("Frame", "UIParent")
C_Timer = { After = function(_, fn) fn() end }
function GetTime() return wow.now end
function UnitName() return "Alex" end
function print(...)
  local parts = {}
  for i = 1, select("#", ...) do parts[#parts + 1] = tostring((select(i, ...))) end
  table.insert(wow.printed, table.concat(parts, " "))
end

return wow
