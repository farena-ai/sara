-- luacheck settings for the addon (the WoW API is read-only; the saved variables are the addon's own).
std = "lua51"
max_line_length = false
exclude_files = { "tests/**" }
globals = { "__PROJECT_IDENT__DB", "SlashCmdList" }
read_globals = {
  "CreateFrame", "UIParent", "GetTime", "UnitName", "C_Timer", "DEFAULT_CHAT_FRAME", "hooksecurefunc",
  "InCombatLockdown", "GetAddOnMetadata", "C_AddOns", "wipe", "strsplit", "strtrim", "tinsert", "tremove",
  "_G",
}
