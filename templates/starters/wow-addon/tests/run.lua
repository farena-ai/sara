-- The test harness: plain Lua, no packages. It loads the WoW stand-ins, then the addon's files in the
-- .toc's order (each gets the addon name and its table, like the game does), then runs every suite
-- below and prints TAP (ok / not ok lines). Exit code 0 when everything passed.
--   lua tests/run.lua        (from the addon's folder)
local realPrint = print
local wow = dofile("tests/wowstub.lua")

local toc = "__PROJECT_NAME__.toc"
assert(io.open(toc), "run this from the addon's folder (no " .. toc .. " here)")
local addon = (toc:gsub("%.toc$", ""))
local ns = {}
for line in io.lines(toc) do
  local file = line:match("^%s*([^#%s][^\r\n]-)%s*$")
  if file and file:match("%.lua$") then
    local chunk = assert(loadfile((file:gsub("\\", "/"))))
    chunk(addon, ns)
  end
end

local suites = { "tests/core_test.lua" }
local n, failed = 0, 0
local t = {}
function t.eq(got, want, what)
  if got ~= want then error((what and (what .. ": ") or "") .. "expected " .. tostring(want) .. ", got " .. tostring(got), 2) end
end
function t.ok(v, what) if not v then error(what or "expected true", 2) end end
function t.test(name, fn)
  n = n + 1
  local ok, err = pcall(fn)
  if ok then realPrint("ok " .. n .. " - " .. name)
  else
    failed = failed + 1
    realPrint("not ok " .. n .. " - " .. name)
    realPrint("# " .. tostring(err))
  end
end

for _, s in ipairs(suites) do dofile(s)(t, { addon = addon, ns = ns, wow = wow }) end
realPrint("1.." .. n)
os.exit(failed == 0 and 0 or 1)
