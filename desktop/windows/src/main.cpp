// Sara for Windows (Phase 33): a native window around the owner's own Sara server, using the
// system's Edge WebView2. Tray icon (keeps running when the window is closed), notifications,
// start with Windows, microphone for calls, first-run setup (server address, then the server's own
// /pair page for the sign-in code). No credentials are stored here: the sign-in is the server's
// session cookie, kept in this user's WebView2 profile.
// Phase 55: works the same against a Sara on another computer or server (the installer's
// "Connect to a Sara somewhere else" installs only this app): a different server from the tray menu,
// and a "can't reach your Sara" page with Try again.
// Phase 68: several Sara servers in one app, each with its own sign-in. Every server has its own
// WebView2 profile (cookies, storage, cache: kept apart, encrypted by WebView2 with this Windows
// user's DPAPI key); the first one is the profile used before 1.8, so an update keeps its sign-in.
// The tray menu and the page's ⇄ menu switch between them without signing out.
// Phase 75 (the new look): a dark or light title bar that follows the page's theme (Night / Day),
// Mica behind it on Windows 11 22H2+, the page drawn into the title area (WebView2's non-client
// region support: CSS app-region: drag) with the native minimize / maximize / close buttons kept
// (DWM draws them; snap layouts on the maximize button keep working), and the theme colour from the
// first frame so there is never a white flash. Older Windows or an older WebView2: the normal title
// bar, dark or light. The page learns all of it from window.saraShell (kShellScript below).
// Phase 75 stage 2: worth installing. A global shortcut (Alt+Shift+S by default, changeable from the
// tray menu or the page's settings through the bridge) opens a small floating quick-ask window over
// any app; her face and mood head the tray menu with a "Now" section (background jobs running,
// approvals waiting with Allow / Deny / Open), and the tray tooltip shows her mood. The quick-ask
// page (desktop/shared/quick-ask.html, shared with the Mac app) is served by this app AT the
// server's own address in the same WebView2 profile, so it talks to the server with the same
// sign-in through the normal routes (the AI notice, private mode, household and demo rules apply).
// Phase 75 stage 3: native notifications. Windows toasts (toast.h) for approvals waiting (Allow / Deny
// / Open in Sara, with the command in the text, so an Allow is an informed OK, exactly like the tray's
// Allow; never decided by itself) and reminders (Done / Snooze 10 min), and for the page's own
// notifications (messages, calls), which replace the old tray balloons; a toast for the same event
// replaces the page's instead of adding a second one. Files: "Send to → Sara" in Explorer and
// Sara.exe <files> hand files to the running app (a second start forwards them with WM_COPYDATA);
// they are put into the message box as attachments by the page's own attach code, never sent by
// themselves. The tray menu is dark while the page shows Night.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <commdlg.h>
#include <dwmapi.h>
#include <uxtheme.h>
#include <shellapi.h>
#include <shlobj.h>
#include <shlwapi.h>
#include <wrl.h>
#include <objbase.h>
#include <string>
#include <map>
#include <vector>
#include <algorithm>
#include <ctime>
#include <windowsx.h>
#include <wincodec.h>
#include <wincrypt.h>
#include "WebView2.h"
#include "resource.h"
#include "page-logo.h"
#include "toast.h"
#include "quick-context.h"  // quick ask: selected text, this window
#include "screen-watch.h"   // V4.5: the screen companion (off by default)
#include "voice-pill.h"     // the listening / thinking / speaking pill
#include "wake.h"
#include "save-files.h"
#include "meeting-rec.h"
#include "server-counts.h"  // U2.8/U2.11: the taskbar count, every server's unread
#include "ui-watch.h"       // LAGFIX: how long one message kept the window thread busy
#include <wtsapi32.h>
#include <memory>
#include <thread>
#include <atomic>
#include "hands.h"
#include "hands-files.h"  // 3.5.x: "Which folders" (a picked folder is checked there)
#include "app-update.h"
#include "brand.h"
#include <propkey.h>
#include <propvarutil.h>
#include <set>
#include <mutex>

using Microsoft::WRL::Callback;
using Microsoft::WRL::ComPtr;

// The version is package.json's (CMakeLists.txt passes it in), so Settings → This computer shows
// the release it came with.
#ifndef SARA_APP_VERSION
#define SARA_APP_VERSION "0.0.0-dev"
#endif
#define SARA_WIDEN2(x) L##x
#define SARA_WIDEN(x) SARA_WIDEN2(x)
static const wchar_t* kVersion = SARA_WIDEN(SARA_APP_VERSION);
static const wchar_t* kWindowClass = L"SaraDesktopWindow";
static const UINT WM_APP_TRAY = WM_APP + 1;
static const UINT WM_APP_SHOW = WM_APP + 2;
static const UINT WM_APP_BALLOON = WM_APP + 3;
static const UINT WM_APP_SWITCH = WM_APP + 4;   // switch to g_switchTo (from the message loop)
static const UINT WM_APP_REMOVED = WM_APP + 5;  // finish removing a server (sign-in cleared)
static const UINT WM_APP_TOAST = WM_APP + 6;    // Phase 75 stage 3: a click on a toast (queued)
static const ULONG_PTR kCopyFiles = 0x53415246; // 'SARF': WM_COPYDATA with file paths from a second start
static const size_t kMaxFiles = 10;
static const UINT kTrayId = 1;
static const UINT_PTR kRemoveTimer = 7;
static const UINT_PTR kNowTimer = 8;            // Phase 75 stage 2: "Now" in the tray menu, every 45 s
// Computer use: the hands connection is made again after sleep, a network change or the screen unlock.
static const UINT WM_APP_NETCHANGE = WM_APP + 7;  // from NotifyIpInterfaceChange's thread
static const UINT WM_APP_FOCUSPAGE = WM_APP + 8;  // 3.5.1: the keyboard back to the page in front (focusPageIfFrame; any thread)
static const UINT_PTR kHandsNetTimer = 9;        // a short wait after a network change (they come in bursts)
// The app updates itself (src/app-update.cpp, docs/desktop.md → How the app updates).
static const UINT WM_APP_UPDATE = WM_APP + 30;    // the updater's status changed (from its thread)
static const UINT_PTR kUpdateTimer = 30;          // every minute: due checks, quiet-moment installs
static const UINT WM_APP_COUNTS = WM_APP + 31;    // U2.11: a server not in use answered (or gave up)
static const UINT_PTR kCountsTimer = 31, kCountsGiveUpTimer = 32;  // U2.11: ask the others every 2 min
static const int kHotkeyId = 1;                 // the quick-ask shortcut (RegisterHotKey)
enum MenuId {
  ID_OPEN = 100, ID_LOGIN, ID_QUIT, ID_CHANGE, ID_SETTINGS, ID_HELP, ID_ASK, ID_HEADER, ID_SHORTCUT_OFF, ID_SENDTO, ID_HANDS_STOP, ID_HANDS_OFF, ID_HANDS_RESUME, ID_HANDS_LOG, ID_HANDS_STATUS, ID_APP_UPDATE,
  ID_SERVER0 = 200, ID_NOW0 = 300, ID_ALLOW0 = 340, ID_DENY0 = 380, ID_SHORTCUT0 = 420
};
static const size_t kNowMax = 10;

static HINSTANCE g_inst;
static HWND g_wnd;
static ComPtr<ICoreWebView2Controller> g_controller;
static ComPtr<ICoreWebView2> g_web;
static ComPtr<ICoreWebView2Environment> g_env;
static std::wstring g_profile;       // Phase 68: the server in use (s1, s2, …)
static std::wstring g_switchTo, g_switchPath;
static std::wstring g_removing;      // being signed out and forgotten
static std::wstring g_removeAfterLoad;
static std::wstring g_nextPath = L"/";
static NOTIFYICONDATAW g_tray{};
static std::wstring g_server;        // e.g. https://sara.example.com (origin, no trailing slash)
static std::wstring g_pendingConv;   // conversation to open when a notification is clicked
static bool g_quitting = false;
static bool g_toldAboutTray = false;

// ---------- small helpers ----------
static std::wstring dataDir() {
#ifdef SARA_TEST_HOOKS
  // Test builds only (cmake -DSARA_TEST_HOOKS=ON): a data folder of their own, so a test run never
  // touches the real app's settings or sign-ins on this PC. Release builds don't contain this.
  wchar_t t[MAX_PATH];
  if (GetEnvironmentVariableW(L"SARA_DESKTOP_TEST_DIR", t, MAX_PATH) > 0) {
    CreateDirectoryW(t, nullptr);
    return t;
  }
#endif
  wchar_t* p = nullptr;
  std::wstring dir;
  if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_LocalAppData, 0, nullptr, &p))) dir = std::wstring(p) + L"\\Sara";
  CoTaskMemFree(p);
  CreateDirectoryW(dir.c_str(), nullptr);
  return dir;
}
static std::wstring iniPath() { return dataDir() + L"\\desktop.ini"; }
/** A test run (test builds with SARA_DESKTOP_TEST_DIR): its own AUMID, toast activator, single-instance
 *  lock and Send To entry, so it never touches the real app's on this PC. */
static bool testRun() {
#ifdef SARA_TEST_HOOKS
  return GetEnvironmentVariableW(L"SARA_DESKTOP_TEST_DIR", nullptr, 0) > 0;
#else
  return false;
#endif
}
// Phase 75 stage 3: who Sara is to Windows (toasts, taskbar grouping) and the COM class that takes
// clicks on her toasts. The installer's Start-menu shortcut carries the same two (sara.iss).
static const wchar_t* kAumid = L"BackstageCoding.Sara";
static const wchar_t* kToastClsidText = L"{57448757-B168-47CE-9852-892129855C82}";
static const CLSID kToastClsid = {0x57448757, 0xb168, 0x47ce, {0x98, 0x52, 0x89, 0x21, 0x29, 0x85, 0x5c, 0x82}};
static const CLSID kToastClsidTest = {0x06518ab6, 0xe425, 0x4c52, {0xa9, 0x2f, 0xfb, 0x52, 0xbe, 0x78, 0x67, 0xe6}};
static const wchar_t* aumid() { return testRun() ? L"BackstageCoding.Sara.Test" : kAumid; }
static const wchar_t* toastClsidText() { return testRun() ? L"{06518AB6-E425-4C52-A92F-FB52BE7867E6}" : kToastClsidText; }
static const CLSID& toastClsid() { return testRun() ? kToastClsidTest : kToastClsid; }
static std::wstring getPref(const wchar_t* key, const wchar_t* def = L"") {
  wchar_t buf[2048];
  GetPrivateProfileStringW(L"sara", key, def, buf, 2048, iniPath().c_str());
  return buf;
}
static void setPref(const wchar_t* key, const std::wstring& v) { WritePrivateProfileStringW(L"sara", key, v.c_str(), iniPath().c_str()); }
static bool prefOn(const wchar_t* key, bool def) { return getPref(key, def ? L"1" : L"0") == L"1"; }
static std::wstring getIni(const std::wstring& section, const wchar_t* key) {
  wchar_t buf[2048];
  GetPrivateProfileStringW(section.c_str(), key, L"", buf, 2048, iniPath().c_str());
  return buf;
}
static void setIni(const std::wstring& section, const wchar_t* key, const std::wstring& v) { WritePrivateProfileStringW(section.c_str(), key, v.c_str(), iniPath().c_str()); }

static std::wstring exePath() {
  wchar_t buf[MAX_PATH];
  GetModuleFileNameW(nullptr, buf, MAX_PATH);
  return buf;
}
static std::wstring exeDir() {
  std::wstring p = exePath();
  return p.substr(0, p.find_last_of(L'\\'));
}
/** Phase 46c: installed by Sara-Setup.exe together with the server (SaraService.exe beside it). The
 *  installer then owns the program folder, shortcuts and uninstall; the app doesn't install itself. */
static bool fileExists(const std::wstring& p) { return GetFileAttributesW(p.c_str()) != INVALID_FILE_ATTRIBUTES; }
static bool installedWithServer() { return fileExists(exeDir() + L"\\SaraService.exe"); }
/** Phase 55: installed by Sara-Setup.exe (with her server, or the app only for a Sara elsewhere):
 *  the installer owns the folder, shortcut and uninstall entry. */
static bool installedBySetup() { return installedWithServer() || fileExists(exeDir() + L"\\unins000.exe"); }
/** How the app updates: 'server' (Sara's server here brings it), 'remote' (app only: by itself), 'manual'. */
static std::wstring updateHow() { return installedWithServer() ? L"server" : installedBySetup() ? L"remote" : L"manual"; }
/** Her port on this computer (sara.env next to SaraService.exe), or "" when she doesn't run here. */
static std::wstring localPort() {
  if (!installedWithServer()) return L"";
  FILE* f = nullptr;
  if (_wfopen_s(&f, (exeDir() + L"\\sara.env").c_str(), L"r, ccs=UTF-8") != 0 || !f) return L"";
  std::wstring port;
  wchar_t line[1024];
  while (fgetws(line, 1024, f)) {
    std::wstring l = line;
    if (l.rfind(L"SARA_PORT=", 0) != 0) continue;
    for (wchar_t c : l.substr(10))
      if (iswdigit(c)) port += c;
      else break;
  }
  fclose(f);
  return port;
}

static std::string toUtf8(const std::wstring& w) {
  if (w.empty()) return {};
  int n = WideCharToMultiByte(CP_UTF8, 0, w.data(), (int)w.size(), nullptr, 0, nullptr, nullptr);
  std::string s(n, '\0');
  WideCharToMultiByte(CP_UTF8, 0, w.data(), (int)w.size(), s.data(), n, nullptr, nullptr);
  return s;
}
static std::wstring fromUtf8(const std::string& s) {
  if (s.empty()) return {};
  int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), (int)s.size(), nullptr, 0);
  std::wstring w(n, L'\0');
  MultiByteToWideChar(CP_UTF8, 0, s.data(), (int)s.size(), w.data(), n);
  return w;
}

static std::wstring jsonEscape(const std::wstring& s) {
  std::wstring o;
  for (wchar_t c : s) {
    switch (c) {
      case L'"': o += L"\\\""; break;
      case L'\\': o += L"\\\\"; break;
      case L'\n': o += L"\\n"; break;
      case L'\r': o += L"\\r"; break;
      case L'\t': o += L"\\t"; break;
      default:
        if (c < 0x20) { wchar_t b[8]; swprintf(b, 8, L"\\u%04x", c); o += b; } else o += c;
    }
  }
  return o;
}

/** Parses a flat JSON object of string / number / boolean values (all the bridge sends). */
static std::map<std::wstring, std::wstring> parseFlatJson(const std::wstring& s) {
  std::map<std::wstring, std::wstring> out;
  size_t i = 0;
  auto ws = [&] { while (i < s.size() && iswspace(s[i])) i++; };
  auto str = [&]() -> std::wstring {
    std::wstring v;
    i++;  // opening quote
    while (i < s.size() && s[i] != L'"') {
      if (s[i] == L'\\' && i + 1 < s.size()) {
        wchar_t e = s[++i];
        if (e == L'n') v += L'\n';
        else if (e == L't') v += L'\t';
        else if (e == L'r') v += L'\r';
        else if (e == L'u' && i + 4 < s.size()) { v += (wchar_t)wcstol(s.substr(i + 1, 4).c_str(), nullptr, 16); i += 4; }
        else v += e;
      } else v += s[i];
      i++;
    }
    i++;  // closing quote
    return v;
  };
  ws();
  if (i >= s.size() || s[i] != L'{') return out;
  i++;
  while (i < s.size()) {
    ws();
    if (s[i] == L'}') break;
    if (s[i] != L'"') break;
    std::wstring k = str();
    ws();
    if (s[i] != L':') break;
    i++;
    ws();
    std::wstring v;
    if (s[i] == L'"') v = str();
    else {
      size_t st = i;
      while (i < s.size() && s[i] != L',' && s[i] != L'}') i++;
      v = s.substr(st, i - st);
      while (!v.empty() && iswspace(v.back())) v.pop_back();
    }
    out[k] = v;
    ws();
    if (i < s.size() && s[i] == L',') i++;
  }
  return out;
}

/** A host that's reached without HTTPS when no scheme is typed: localhost, *.local and IP
 *  addresses (a home network, Tailscale's 100.x addresses). The installer uses the same rule. */
static bool plainHttpHost(const std::wstring& hostPort) {
  if (!hostPort.empty() && hostPort[0] == L'[') return true;  // IPv6
  std::wstring name = hostPort.substr(0, hostPort.find(L':'));
  if (name == L"localhost") return true;
  if (name.size() > 6 && name.compare(name.size() - 6, 6, L".local") == 0) return true;
  int parts = 0, digits = 0, value = 0;
  for (size_t i = 0; i <= name.size(); i++) {
    wchar_t c = i < name.size() ? name[i] : L'.';
    if (c == L'.') {
      if (digits == 0 || value > 255) return false;
      parts++;
      digits = value = 0;
    } else if (iswdigit(c) && digits < 3) {
      value = value * 10 + (c - L'0');
      digits++;
    } else return false;
  }
  return parts == 4;
}

/** "https://host:port/anything" → "https://host:port"; empty if it isn't an http(s) address.
 *  Without a scheme: https, except for plainHttpHost addresses. */
static std::wstring originOf(std::wstring url) {
  while (!url.empty() && iswspace(url.back())) url.pop_back();
  while (!url.empty() && iswspace(url.front())) url.erase(url.begin());
  if (url.find(L"://") == std::wstring::npos) {
    std::wstring host = url.substr(0, url.find_first_of(L"/?#"));
    for (auto& c : host) c = towlower(c);
    url = (plainHttpHost(host) ? L"http://" : L"https://") + url;
  }
  size_t scheme = url.find(L"://");
  std::wstring sch = url.substr(0, scheme);
  for (auto& c : sch) c = towlower(c);
  if (sch != L"https" && sch != L"http") return L"";
  size_t end = url.find_first_of(L"/?#", scheme + 3);
  std::wstring host = url.substr(scheme + 3, end == std::wstring::npos ? std::wstring::npos : end - scheme - 3);
  if (host.empty() || host.find_first_of(L" @\\") != std::wstring::npos) return L"";
  for (auto& c : host) c = towlower(c);
  return sch + L"://" + host;
}
static bool sameOrigin(const std::wstring& uri) {
  if (g_server.empty()) return false;
  std::wstring o = originOf(uri);
  return !o.empty() && o == g_server;
}

// ---------- Phase 68: the saved servers ----------
// desktop.ini: [servers] list=s1,s2 active=s2; [server.s1] url, name, named, emoji, lastUsed.
// No sign-in is stored here: each server's sign-in is its session cookie in its own WebView2
// profile (s1: the default profile, as before 1.8; the others: "sara-<id>").
struct Profile {
  std::wstring id, url, name, emoji;
  bool named = false;
  long long lastUsed = 0;
};
static std::wstring hostOfUrl(const std::wstring& url) {
  size_t p = url.find(L"://");
  return p == std::wstring::npos ? url : url.substr(p + 3);
}
static std::vector<std::wstring> profileIds() {
  std::vector<std::wstring> out;
  std::wstring list = getIni(L"servers", L"list"), cur;
  for (wchar_t c : list + L",") {
    if (c == L',') {
      if (!cur.empty()) out.push_back(cur);
      cur.clear();
    } else if (iswalnum(c)) cur += c;
  }
  return out;
}
static void setProfileIds(const std::vector<std::wstring>& ids) {
  std::wstring list;
  for (auto& i : ids) list += (list.empty() ? L"" : L",") + i;
  setIni(L"servers", L"list", list);
}
static Profile loadProfile(const std::wstring& id) {
  std::wstring sec = L"server." + id;
  Profile p;
  p.id = id;
  p.url = getIni(sec, L"url");
  p.name = getIni(sec, L"name");
  if (p.name.empty()) p.name = hostOfUrl(p.url);
  p.emoji = getIni(sec, L"emoji");
  p.named = getIni(sec, L"named") == L"1";
  p.lastUsed = _wtoi64(getIni(sec, L"lastUsed").c_str());
  return p;
}
static void saveProfile(const Profile& p) {
  std::wstring sec = L"server." + p.id;
  setIni(sec, L"url", p.url);
  setIni(sec, L"name", p.name);
  setIni(sec, L"named", p.named ? L"1" : L"0");
  setIni(sec, L"emoji", p.emoji);
  setIni(sec, L"lastUsed", std::to_wstring(p.lastUsed));
}
static std::vector<Profile> profiles() {
  std::vector<Profile> out;
  for (auto& id : profileIds()) {
    Profile p = loadProfile(id);
    if (!p.url.empty()) out.push_back(p);
  }
  return out;
}
static std::wstring lower(std::wstring s) {
  for (auto& c : s) c = towlower(c);
  return s;
}
/** A name no other saved server uses: "Sara", then "Sara (127.0.0.1:7882)". */
static std::wstring uniqueName(const std::wstring& wanted, const std::wstring& url, const std::wstring& self) {
  auto taken = [&](const std::wstring& n) {
    for (auto& p : profiles())
      if (p.id != self && lower(p.name) == lower(n)) return true;
    return false;
  };
  std::wstring base = wanted.empty() ? hostOfUrl(url) : wanted.substr(0, 60);
  if (!taken(base)) return base;
  std::wstring withHost = base + L" (" + hostOfUrl(url) + L")";
  if (!taken(withHost)) return withHost;
  for (int i = 2;; i++)
    if (!taken(withHost + L" " + std::to_wstring(i))) return withHost + L" " + std::to_wstring(i);
}
/** The saved server at exactly this address, or a new one (not signed in yet). */
static std::wstring profileFor(const std::wstring& url) {
  for (auto& p : profiles())
    if (p.url == url) return p.id;
  auto ids = profileIds();
  std::wstring id;
  for (int i = 1;; i++) {
    id = L"s" + std::to_wstring(i);
    bool used = false;
    for (auto& x : ids) used = used || x == id;
    if (!used && loadProfile(id).url.empty()) break;
  }
  Profile p;
  p.id = id;
  p.url = url;
  p.name = uniqueName(L"", url, id);
  saveProfile(p);
  ids.push_back(id);
  setProfileIds(ids);
  return id;
}
static void updateTrayTip();
static void handsSync();
// U2.11: a server just left: its next count is a baseline (what its page showed is not told again).
static std::set<std::wstring> g_countsQuiet;
/** Makes it the one in use (the address is also kept in "server", as before 1.8). */
static void activate(const std::wstring& id) {
  if (!g_profile.empty() && g_profile != id) g_countsQuiet.insert(g_profile);
  Profile p = loadProfile(id);
  p.lastUsed = (long long)time(nullptr);
  saveProfile(p);
  g_profile = id;
  g_server = p.url;
  setIni(L"servers", L"active", id);
  setPref(L"server", p.url);
  updateTrayTip();
  handsSync();  // Phase 87: Sara's hands follow the server in use
}
/** The one server saved before 1.8 becomes profile s1, with its sign-in, with nothing to do. */
static void migrateProfiles() {
  if (!profileIds().empty() || g_server.empty()) return;
  Profile p;
  p.id = L"s1";
  p.url = g_server;
  p.name = hostOfUrl(g_server);
  p.lastUsed = (long long)time(nullptr);
  saveProfile(p);
  setProfileIds({L"s1"});
  setIni(L"servers", L"active", L"s1");
}
// U2.11: each saved server's unread messages, the same count as its sidebar pill (the one in use:
// its page's 'badge' message; the others: the counts poller below). The taskbar shows the sum.
static std::map<std::wstring, int> g_unread;
static int unreadOf(const std::wstring& id) {
  auto it = g_unread.find(id);
  return it == g_unread.end() ? 0 : it->second;
}
static void applyBadge();
static void forgetProfile(const std::wstring& id) {
  auto ids = profileIds();
  std::vector<std::wstring> keep;
  for (auto& x : ids)
    if (x != id) keep.push_back(x);
  setProfileIds(keep);
  WritePrivateProfileStringW((L"server." + id).c_str(), nullptr, nullptr, iniPath().c_str());
  if (id == g_profile) sarahands::stop();  // Phase 87: its hands token went with it
  g_unread.erase(id);  // U2.11: its count leaves the taskbar sum
  applyBadge();
}
static std::wstring serversJson() {
  std::wstring out = L"{\"servers\":[";
  bool first = true;
  for (auto& p : profiles()) {
    out += (first ? L"" : L",") + std::wstring(L"{\"id\":\"") + jsonEscape(p.id) + L"\",\"name\":\"" + jsonEscape(p.name) + L"\",\"host\":\"" + jsonEscape(hostOfUrl(p.url)) +
           L"\",\"emoji\":\"" + jsonEscape(p.emoji) + L"\",\"active\":" + (p.id == g_profile ? L"true" : L"false") +
           L",\"unread\":" + std::to_wstring(unreadOf(p.id)) + L"}";
    first = false;
  }
  return out + L"]}";
}

// ---------- start with Windows ----------
static const wchar_t* kRunKey = L"Software\\Microsoft\\Windows\\CurrentVersion\\Run";
static bool startAtLogin() {
  HKEY k;
  if (RegOpenKeyExW(HKEY_CURRENT_USER, kRunKey, 0, KEY_READ, &k) != ERROR_SUCCESS) return false;
  bool on = RegQueryValueExW(k, L"Sara", nullptr, nullptr, nullptr, nullptr) == ERROR_SUCCESS;
  RegCloseKey(k);
  return on;
}
static void setStartAtLogin(bool on) {
  HKEY k;
  if (RegOpenKeyExW(HKEY_CURRENT_USER, kRunKey, 0, KEY_SET_VALUE, &k) != ERROR_SUCCESS) return;
  if (on) {
    std::wstring cmd = L"\"" + exePath() + L"\" --background";
    RegSetValueExW(k, L"Sara", 0, REG_SZ, (const BYTE*)cmd.c_str(), (DWORD)((cmd.size() + 1) * sizeof(wchar_t)));
  } else RegDeleteValueW(k, L"Sara");
  RegCloseKey(k);
}

// ---------- Phase 75 stage 3: shortcuts that say they are Sara (AUMID + toast activator) ----------
/** Puts Sara's AUMID and toast activator on a shortcut, so the taskbar groups the window with its
 *  pin and Windows knows whose toasts they are. */
static bool stampLink(IShellLinkW* link) {
  ComPtr<IPropertyStore> props;
  if (!link || FAILED(link->QueryInterface(IID_PPV_ARGS(&props)))) return false;
  PROPVARIANT v;
  bool ok = SUCCEEDED(InitPropVariantFromString(aumid(), &v));
  if (ok) {
    ok = SUCCEEDED(props->SetValue(PKEY_AppUserModel_ID, v));
    PropVariantClear(&v);
  }
  if (ok && SUCCEEDED(InitPropVariantFromCLSID(toastClsid(), &v))) {
    props->SetValue(PKEY_AppUserModel_ToastActivatorCLSID, v);
    PropVariantClear(&v);
  }
  return ok && SUCCEEDED(props->Commit());
}
/** An existing shortcut to this exe (Start menu, a taskbar pin) made before 2.7: stamped once. */
static void stampShortcut(const std::wstring& lnk, const std::wstring& target) {
  if (!fileExists(lnk)) return;
  ComPtr<IShellLinkW> link;
  ComPtr<IPersistFile> file;
  if (FAILED(CoCreateInstance(CLSID_ShellLink, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&link))) || FAILED(link.As(&file)) || FAILED(file->Load(lnk.c_str(), STGM_READWRITE))) return;
  wchar_t path[MAX_PATH] = L"";
  if (FAILED(link->GetPath(path, MAX_PATH, nullptr, SLGP_RAWPATH)) || _wcsicmp(path, target.c_str()) != 0) return;
  ComPtr<IPropertyStore> props;
  PROPVARIANT v;
  PropVariantInit(&v);
  if (SUCCEEDED(link.As(&props)) && SUCCEEDED(props->GetValue(PKEY_AppUserModel_ID, &v)) && v.vt == VT_LPWSTR && v.pwszVal && wcscmp(v.pwszVal, aumid()) == 0) {
    PropVariantClear(&v);
    return;
  }
  PropVariantClear(&v);
  if (stampLink(link.Get())) file->Save(lnk.c_str(), TRUE);
}
// The shortcut's file name is what the Start menu shows: the product's name (sara.iss AppTitle).
// Shortcuts and taskbar pins made before the rename keep the old name, so both are looked for.
static const wchar_t* const kLinkNames[] = {L"\\Noetrel.lnk", L"\\Sara.lnk"};
static void stampShortcuts() {
  std::wstring exe = exePath();
  for (auto name : kLinkNames) {
    for (auto id : {FOLDERID_Programs, FOLDERID_CommonPrograms}) {
      wchar_t* p = nullptr;
      if (SUCCEEDED(SHGetKnownFolderPath(id, 0, nullptr, &p))) stampShortcut(std::wstring(p) + name, exe);  // the common one only with the rights to
      CoTaskMemFree(p);
    }
    wchar_t* p = nullptr;
    if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_RoamingAppData, 0, nullptr, &p))) stampShortcut(std::wstring(p) + L"\\Microsoft\\Internet Explorer\\Quick Launch\\User Pinned\\TaskBar" + name, exe);
    CoTaskMemFree(p);
  }
}

// ---------- Phase 75 stage 3: "Send to → Sara" in Explorer ----------
// A shortcut in the user's SendTo folder, made on the first start and kept pointing at this exe;
// the tray menu turns it off and on (desktop.ini sendTo=0/1). Explorer starts Sara.exe with the
// files; a running Sara gets them from that second start (WM_COPYDATA) and puts them in the
// message box as attachments.
static std::wstring sendToPath() {
  wchar_t* p = nullptr;
  std::wstring out;
  if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_SendTo, 0, nullptr, &p))) out = std::wstring(p) + (testRun() ? L"\\Sara (test).lnk" : L"\\Sara.lnk");
  CoTaskMemFree(p);
  return out;
}
static bool sendToOn() { return getPref(L"sendTo") == L"1"; }
static void makeSendTo() {
  std::wstring lnk = sendToPath();
  if (lnk.empty()) return;
  ComPtr<IShellLinkW> link;
  if (FAILED(CoCreateInstance(CLSID_ShellLink, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&link)))) return;
  link->SetPath(exePath().c_str());
  link->SetDescription(L"Give these files to Sara: they're attached to your message in her window, and you send it.");
  link->SetIconLocation(exePath().c_str(), 0);
  stampLink(link.Get());
  ComPtr<IPersistFile> file;
  if (SUCCEEDED(link.As(&file))) file->Save(lnk.c_str(), TRUE);
}
static void setSendTo(bool on) {
  setPref(L"sendTo", on ? L"1" : L"0");
  if (on) makeSendTo();
  else if (!sendToPath().empty()) DeleteFileW(sendToPath().c_str());
}
/** First start: on. Later: kept as the owner left it, pointing at this exe (it may have moved). */
static void ensureSendTo() {
  if (getPref(L"sendTo").empty()) return setSendTo(true);
  if (!sendToOn()) return;
  std::wstring lnk = sendToPath();
  ComPtr<IShellLinkW> link;
  ComPtr<IPersistFile> file;
  wchar_t path[MAX_PATH] = L"";
  if (fileExists(lnk) && SUCCEEDED(CoCreateInstance(CLSID_ShellLink, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&link))) && SUCCEEDED(link.As(&file)) &&
      SUCCEEDED(file->Load(lnk.c_str(), STGM_READ)) && SUCCEEDED(link->GetPath(path, MAX_PATH, nullptr, SLGP_RAWPATH)) && _wcsicmp(path, exePath().c_str()) == 0)
    return;
  makeSendTo();
}

// ---------- install (a downloaded Sara.exe puts itself in the user's Programs and Start menu) ----------
static bool installIfNeeded() {
  wchar_t* p = nullptr;
  if (FAILED(SHGetKnownFolderPath(FOLDERID_UserProgramFiles, KF_FLAG_CREATE, nullptr, &p))) return false;
  std::wstring dir = std::wstring(p) + L"\\Sara";
  CoTaskMemFree(p);
  std::wstring target = dir + L"\\Sara.exe";
  std::wstring self = exePath();
  if (_wcsicmp(self.c_str(), target.c_str()) == 0) return false;  // already running the installed copy
  CreateDirectoryW(dir.c_str(), nullptr);
  if (!CopyFileW(self.c_str(), target.c_str(), FALSE)) return false;  // e.g. the installed one is running: just run from here
  // Start menu shortcut.
  if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_Programs, 0, nullptr, &p))) {
    std::wstring lnk = std::wstring(p) + kLinkNames[0];
    CoTaskMemFree(p);
    ComPtr<IShellLinkW> link;
    if (SUCCEEDED(CoCreateInstance(CLSID_ShellLink, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&link)))) {
      link->SetPath(target.c_str());
      link->SetDescription(BRAND_W L": your own AI companion");
      link->SetIconLocation(target.c_str(), 0);
      stampLink(link.Get());  // Phase 75 stage 3: toasts and taskbar pins know it's Sara
      ComPtr<IPersistFile> file;
      if (SUCCEEDED(link.As(&file))) file->Save(lnk.c_str(), TRUE);
    }
  }
  if (startAtLogin()) setStartAtLogin(true);  // point the login entry at the installed copy
  // Listed in Settings → Apps, with Uninstall.
  HKEY k;
  if (RegCreateKeyExW(HKEY_CURRENT_USER, L"Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\SaraDesktop", 0, nullptr, 0, KEY_SET_VALUE, nullptr, &k, nullptr) == ERROR_SUCCESS) {
    auto put = [&](const wchar_t* name, const std::wstring& v) { RegSetValueExW(k, name, 0, REG_SZ, (const BYTE*)v.c_str(), (DWORD)((v.size() + 1) * sizeof(wchar_t))); };
    put(L"DisplayName", BRAND_W);
    put(L"DisplayVersion", kVersion);
    put(L"Publisher", L"Backstage Coding");
    put(L"DisplayIcon", target);
    put(L"InstallLocation", dir);
    put(L"UninstallString", L"\"" + target + L"\" --uninstall");
    DWORD one = 1;
    RegSetValueExW(k, L"NoModify", 0, REG_DWORD, (const BYTE*)&one, sizeof(one));
    RegSetValueExW(k, L"NoRepair", 0, REG_DWORD, (const BYTE*)&one, sizeof(one));
    RegCloseKey(k);
  }
  ShellExecuteW(nullptr, L"open", target.c_str(), nullptr, dir.c_str(), SW_SHOWNORMAL);
  return true;
}

/** Settings → Apps → Uninstall: removes the app, its shortcut, login entry and data on this PC. */
static void uninstall() {
  if (installedBySetup()) {
    // Sara-Setup.exe installed the app (with the server, or the app only): its uninstaller removes
    // it (and, with a server, asks about her data).
    std::wstring unins = exeDir() + L"\\unins000.exe";
    if (GetFileAttributesW(unins.c_str()) != INVALID_FILE_ATTRIBUTES) ShellExecuteW(nullptr, L"open", unins.c_str(), nullptr, exeDir().c_str(), SW_SHOWNORMAL);
    else MessageBoxW(nullptr, BRAND_W L" was installed with Sara-Setup. Remove it from Settings → Apps → " BRAND_W L".", BRAND_W, MB_OK | MB_ICONINFORMATION | MB_SETFOREGROUND | MB_TOPMOST);
    return;
  }
  if (MessageBoxW(nullptr, L"Remove " BRAND_W L" from this computer? Your conversations stay on your " BRAND_W L" server; this only removes the app here.", BRAND_W, MB_YESNO | MB_ICONQUESTION | MB_SETFOREGROUND | MB_TOPMOST) != IDYES) return;
  if (HWND other = FindWindowW(kWindowClass, nullptr)) {  // 3.5.2: titled with her name
    // Quit the running app and wait for it (and its WebView) to finish, so nothing is rewritten afterwards.
    DWORD pid = 0;
    GetWindowThreadProcessId(other, &pid);
    HANDLE proc = OpenProcess(SYNCHRONIZE, FALSE, pid);
    PostMessageW(other, WM_COMMAND, ID_QUIT, 0);
    if (proc) {
      WaitForSingleObject(proc, 15000);
      CloseHandle(proc);
    }
    Sleep(3000);
  }
  setStartAtLogin(false);
  RegDeleteTreeW(HKEY_CURRENT_USER, L"Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\SaraDesktop");
  // Phase 75 stage 3: her Send To entry, her toasts and their registration.
  if (!sendToPath().empty()) DeleteFileW(sendToPath().c_str());
  saratoast::unregisterApp(aumid(), toastClsidText());
  wchar_t* p = nullptr;
  if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_Programs, 0, nullptr, &p))) {
    for (auto name : kLinkNames) DeleteFileW((std::wstring(p) + name).c_str());
    CoTaskMemFree(p);
  }
  // The app's own folder and its data are removed once this process has exited.
  std::wstring self = exePath();
  std::wstring dir = self.substr(0, self.find_last_of(L'\\'));
  // (WebView2 can take several seconds to let go of its files, so it keeps trying for up to 30 s.)
  std::wstring data = dataDir();
  std::wstring cmd;
  if (GetFileAttributesW((data + L"\\data").c_str()) != INVALID_FILE_ATTRIBUTES) {
    // A Sara server keeps her data in <this folder>\data (Phase 46c): remove only the app's own files.
    std::wstring wv = data + L"\\WebView";
    cmd = L"/c timeout /t 3 /nobreak >nul & del /q \"" + data + L"\\desktop.ini\" \"" + data + L"\\desktop.log\" 2>nul & for /l %i in (1,1,15) do (if exist \"" + dir +
          L"\" rmdir /s /q \"" + dir + L"\" & if exist \"" + wv + L"\" rmdir /s /q \"" + wv + L"\" & if exist \"" + wv + L"\" timeout /t 2 /nobreak >nul)";
  } else {
    cmd = L"/c timeout /t 3 /nobreak >nul & for /l %i in (1,1,15) do (if exist \"" + dir + L"\" rmdir /s /q \"" + dir +
          L"\" & if exist \"" + data + L"\" rmdir /s /q \"" + data + L"\" & if exist \"" + data + L"\" timeout /t 2 /nobreak >nul)";
  }
  ShellExecuteW(nullptr, L"open", L"cmd.exe", cmd.c_str(), nullptr, SW_HIDE);
}

// ---------- window, tray, notifications ----------
static void showWindow() {
  if (!g_wnd) return;
  ShowWindow(g_wnd, IsIconic(g_wnd) ? SW_RESTORE : SW_SHOW);
  SetForegroundWindow(g_wnd);
  if (g_controller) g_controller->put_IsVisible(TRUE);
}
static bool windowInFront() { return g_wnd && IsWindowVisible(g_wnd) && !IsIconic(g_wnd) && GetForegroundWindow() == g_wnd; }

// ---------- Phase 75: theme, title bar, Mica ----------
// The page's theme is Night (dark, the default) or Day. The page tells the app when it changes
// ({type:'theme', theme:'night'|'day'|'system'}); the app remembers it in desktop.ini so the next
// start opens in the right colours before the page has loaded.
static const COLORREF kNight = RGB(0x0f, 0x0d, 0x17);
static const COLORREF kDay = RGB(0xfa, 0xf7, 0xf5);
static std::wstring g_themePref = L"night";  // night | day | system (as the page said)
static bool g_day = false;                    // what is shown now
static bool g_customFrame = false;            // the page draws into the title area
static bool g_wantCustomFrame = false;        // Windows 11 + a WebView2 that has app-region support
static bool g_mica = false;                   // DWMSBT_MAINWINDOW is set (Windows 11 22H2+)
static bool g_wantMica = false;               // the page asked for Mica (its background is see-through)
// The page said it draws its header in the title strip ({type:'shell', titlebar:true}); until then
// (an older Sara server, a page still loading) the app keeps a plain title strip of its own above it.
static bool g_pageTitle = false;
static std::wstring g_pageTitleOrigin;
// Fred fix A: what the check-in reports about the window's top (Settings → Devices, app-installs.json).
static bool g_regions = true;          // this WebView2 lets the page draw in the title area (app-region)
static int g_pageTitleSaid = 0;        // how many times a page said it draws the strip ('shell' / 'theme' titlebar)
static bool g_paintFallback = false;   // buffered paint failed once (the strip was painted without alpha)
static HBRUSH g_bgBrush = nullptr;
static const int kTitlebarDip = 40;           // the page's header strip (CSS px)

static DWORD windowsBuild() {
  static DWORD build = 0;
  if (build) return build;
  using RtlGetVersionFn = LONG(WINAPI*)(OSVERSIONINFOW*);
  if (HMODULE nt = GetModuleHandleW(L"ntdll.dll")) {
    if (auto fn = reinterpret_cast<RtlGetVersionFn>(reinterpret_cast<void*>(GetProcAddress(nt, "RtlGetVersion")))) {
      OSVERSIONINFOW v{sizeof(v)};
      if (fn(&v) == 0) build = v.dwBuildNumber;
    }
  }
#ifdef SARA_TEST_HOOKS
  // Test builds only: pretend to be another Windows (SARA_TEST_WINBUILD=19045 → the Windows 10 path).
  wchar_t fake[16];
  if (GetEnvironmentVariableW(L"SARA_TEST_WINBUILD", fake, 16) > 0 && _wtoi(fake) > 0) build = (DWORD)_wtoi(fake);
#endif
  return build;
}
/** "Windows 11 Home (26100.4061)": for desktop.log and the app's check-in (Settings → Devices). */
static std::wstring osLabel() {
  auto reg = [](const wchar_t* name) {
    wchar_t v[128] = L"";
    DWORD n = sizeof(v);
    RegGetValueW(HKEY_LOCAL_MACHINE, L"SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion", name, RRF_RT_REG_SZ, nullptr, v, &n);
    return std::wstring(v);
  };
  DWORD ubr = 0, n = sizeof(ubr);
  RegGetValueW(HKEY_LOCAL_MACHINE, L"SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion", L"UBR", RRF_RT_REG_DWORD, nullptr, &ubr, &n);
  std::wstring ed = reg(L"EditionID");
  // EditionID: Core (Home), Professional, Enterprise, Education, … (ProductName says "Windows 10" on 11).
  if (ed.rfind(L"Core", 0) == 0) ed = L"Home";
  else if (ed.rfind(L"Professional", 0) == 0) ed = L"Pro";
  DWORD b = windowsBuild();
  std::wstring out = std::wstring(b >= 22000 ? L"Windows 11" : b >= 10240 ? L"Windows 10" : L"Windows") + (ed.empty() ? L"" : L" " + ed.substr(0, 30)) + L" (" + std::to_wstring(b);
  if (ubr) out += L"." + std::to_wstring(ubr);
  return out + L")";
}
static bool systemUsesLight() {
#ifdef SARA_TEST_HOOKS
  // Test builds only: the system's light/dark (SARA_TEST_SYSTEM_THEME=dark|light) without touching it.
  wchar_t t[8];
  if (GetEnvironmentVariableW(L"SARA_TEST_SYSTEM_THEME", t, 8) > 0) return wcscmp(t, L"light") == 0;
#endif
  DWORD v = 0, n = sizeof(v);
  if (RegGetValueW(HKEY_CURRENT_USER, L"Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize", L"AppsUseLightTheme", RRF_RT_REG_DWORD, nullptr, &v, &n) != ERROR_SUCCESS) return false;
  return v != 0;
}
static bool resolveDay(const std::wstring& pref) { return pref == L"day" || (pref == L"system" && systemUsesLight()); }
/** Sara Classic's background: the quick-ask window and the app's own pages (setup, offline). */
static COLORREF baseColor() { return g_day ? kDay : kNight; }
// 3.4.x (wintop): the colour of the page's own top edge, for Day [1] and Night [0], as the server's
// page said ({type:'theme', frame:'#rrggbb'}). The palettes outside Sara Classic (Graphite, Nord, …)
// have other backgrounds than kDay/kNight, so the top resize band and the place under the caption
// buttons showed as a light (or dark) bar of another colour above the page. Remembered in
// desktop.ini (frameDay / frameNight) for the next start; a page that doesn't say: Sara Classic's.
static void logLine(const std::wstring& line);
static COLORREF g_frame[2] = {kNight, kDay};
static bool g_frameSet[2] = {false, false};
static bool g_framePageLocal = false;  // the app's own page is shown (its colours are Sara Classic's)
/** The window's frame, the top band and the place under the caption buttons: the page's top colour. */
static COLORREF themeColor() { return g_frameSet[g_day] && !g_framePageLocal ? g_frame[g_day] : baseColor(); }
/** "#rrggbb" → colour (false for anything else). */
static bool parseHexColor(const std::wstring& s, COLORREF& out) {
  if (s.size() != 7 || s[0] != L'#') return false;
  unsigned v = 0;
  for (size_t i = 1; i < 7; i++) {
    wchar_t c = s[i];
    int d = c >= L'0' && c <= L'9' ? c - L'0' : c >= L'a' && c <= L'f' ? c - L'a' + 10 : c >= L'A' && c <= L'F' ? c - L'A' + 10 : -1;
    if (d < 0) return false;
    v = v * 16 + (unsigned)d;
  }
  out = RGB((v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff);
  return true;
}
static std::wstring hexOfColor(COLORREF c) {
  wchar_t b[8];
  swprintf_s(b, L"#%02x%02x%02x", GetRValue(c), GetGValue(c), GetBValue(c));
  return b;
}
static void loadFrameColors() {
  const wchar_t* keys[2] = {L"frameNight", L"frameDay"};
  for (int i = 0; i < 2; i++) {
    g_frameSet[i] = parseHexColor(getPref(keys[i]), g_frame[i]);
    // 3.5.2: a light colour kept as the Night frame (or a dark one as Day) came from a page that
    // showed the other theme (before `shown`): not used, the page says the right one again.
    COLORREF c = g_frame[i];
    int luma = (GetRValue(c) * 299 + GetGValue(c) * 587 + GetBValue(c) * 114) / 1000;
    if (g_frameSet[i] && (i == 0 ? luma > 140 : luma < 110)) {
      logLine(std::wstring(L"frame: ") + keys[i] + L"=" + hexOfColor(c) + L" doesn't fit that theme: not used");
      g_frameSet[i] = false;
      g_frame[i] = i ? kDay : kNight;
    }
  }
}
static UINT windowDpi() { return g_wnd ? GetDpiForWindow(g_wnd) : 96; }
/** The resize border at the top while the page draws into the title area (not when maximized). */
static int topResizeBand() {
  if (!g_customFrame || !g_wnd || IsZoomed(g_wnd)) return 0;
  UINT dpi = windowDpi();
  return GetSystemMetricsForDpi(SM_CYSIZEFRAME, dpi) + GetSystemMetricsForDpi(SM_CXPADDEDBORDER, dpi);
}
static int titlebarPx() { return MulDiv(kTitlebarDip, (int)windowDpi(), 96); }
/** Where DWM draws minimize / maximize / close, in client coordinates (empty without the custom frame). */
static RECT captionButtons() {
  RECT r{};
  if (!g_customFrame || FAILED(DwmGetWindowAttribute(g_wnd, DWMWA_CAPTION_BUTTON_BOUNDS, &r, sizeof(r)))) return RECT{};
  // The bounds are relative to the window; the client area starts after the left border.
  RECT wr;
  GetWindowRect(g_wnd, &wr);
  POINT origin{0, 0};
  ClientToScreen(g_wnd, &origin);
  OffsetRect(&r, wr.left - origin.x, wr.top - origin.y);
  return r;
}

/** The web view fills the window below the top resize band (or below the app's own title strip
 *  while the page doesn't draw one); with the custom frame its window is cut out under the caption
 *  buttons, so DWM's own buttons show (and take the clicks) there. */
static void layoutWebView() {
  if (!g_controller || !g_wnd) return;
  RECT rc;
  GetClientRect(g_wnd, &rc);
  rc.top += g_customFrame && !g_pageTitle ? titlebarPx() : topResizeBand();
  g_controller->put_Bounds(rc);
  RECT btn = captionButtons();
  for (HWND c = GetWindow(g_wnd, GW_CHILD); c; c = GetWindow(c, GW_HWNDNEXT)) {
    if (!g_customFrame || IsRectEmpty(&btn)) {
      SetWindowRgn(c, nullptr, TRUE);
      continue;
    }
    HRGN all = CreateRectRgn(0, 0, rc.right - rc.left, rc.bottom - rc.top);
    HRGN hole = CreateRectRgn(btn.left - rc.left, btn.top - rc.top, btn.right - rc.left, btn.bottom - rc.top);
    CombineRgn(all, all, hole, RGN_DIFF);
    DeleteObject(hole);
    SetWindowRgn(c, all, TRUE);  // the window owns the region now
  }
}

static void extendFrame() {
  if (!g_wnd) return;
  // Mica: the whole window is "frame", so it shows behind every see-through part of the page.
  MARGINS m = g_mica ? MARGINS{-1, -1, -1, -1} : MARGINS{0, 0, g_customFrame ? titlebarPx() : 0, 0};
  DwmExtendFrameIntoClientArea(g_wnd, &m);
}

static void themeMenus();
// 3.5.2: what the frame shows and why, in desktop.log whenever it changes (a white bar reported
// from another PC can then be told apart: the page's theme, its frame colour, Mica, whose strip).
static std::wstring g_themeLogged;
static HRESULT g_captionHr = S_OK, g_darkHr = S_OK;
static void logThemeState() {
  std::wstring s = L"frame: page theme " + g_themePref + L", shown " + (g_day ? L"day" : L"night") + L", colour " + hexOfColor(themeColor()) +
                   (g_framePageLocal ? L" (the app's own page)" : g_frameSet[g_day] ? L" (the page's)" : L" (built-in: the page didn't say)") +
                   L", title bar " + (g_customFrame ? (g_pageTitle ? L"the page's" : L"the app's own strip") : L"Windows'") + L", backdrop " + (g_mica ? L"mica" : L"solid") +
                   L", dark mode " + (SUCCEEDED(g_darkHr) ? L"ok" : L"failed") + L", caption colour " +
                   (windowsBuild() < 22000 ? L"n/a (Windows 10)" : SUCCEEDED(g_captionHr) ? L"ok" : L"failed (0x" + [] { wchar_t b[12]; swprintf_s(b, L"%08x", (unsigned)g_captionHr); return std::wstring(b); }() + L")");
  if (s == g_themeLogged) return;
  g_themeLogged = s;
  logLine(s);
}
/** Fred fix A: the frame decision in one short line for the app's check-in (who draws the title
 *  strip, its colour and where that came from, the theme shown, whether the page said it draws the
 *  strip, app-region support, Mica, the caption colour call). Plain ASCII, under 160 characters. */
static std::wstring frameReport() {
  std::wstring who = !g_customFrame ? L"windows" : g_pageTitle ? L"page" : L"app";
  std::wstring from = g_framePageLocal ? L"local" : g_frameSet[g_day] ? L"page" : L"builtin";
  return L"strip " + who + L", " + hexOfColor(themeColor()) + L" " + from + L", shown " + (g_day ? L"day" : L"night") + L", pref " + g_themePref +
         L", page said " + std::to_wstring(g_pageTitleSaid) + L"x" + L", regions " + (g_regions ? L"yes" : L"no") + L", mica " + (g_mica ? L"on" : L"off") +
         L", caption " + (windowsBuild() < 22000 ? L"n/a" : SUCCEEDED(g_captionHr) ? L"ok" : L"failed") + L", dpi " + std::to_wstring(windowDpi()) +
         (g_paintFallback ? L", paint fallback" : L"");
}
/** Title bar colours, Mica and the web view's background for the theme shown now. */
static void applyTheme() {
  if (!g_wnd) return;
  BOOL dark = g_day ? FALSE : TRUE;
  // 20 = DWMWA_USE_IMMERSIVE_DARK_MODE (Windows 10 20H1+ and 11); 19 was its number before that.
  g_darkHr = DwmSetWindowAttribute(g_wnd, DWMWA_USE_IMMERSIVE_DARK_MODE, &dark, sizeof(dark));
  if (FAILED(g_darkHr)) g_darkHr = DwmSetWindowAttribute(g_wnd, 19, &dark, sizeof(dark));
  DWORD build = windowsBuild();
  // Mica only when the page asked for it (it then leaves its background see-through, so Mica shows
  // behind the whole header). Otherwise the frame and the place under the caption buttons are the
  // theme colour, the same as the page's own background, so nothing shows as a box.
  g_mica = false;
  if (build >= 22621) {
    DWM_SYSTEMBACKDROP_TYPE type = g_wantMica ? DWMSBT_MAINWINDOW : DWMSBT_NONE;
    g_mica = SUCCEEDED(DwmSetWindowAttribute(g_wnd, DWMWA_SYSTEMBACKDROP_TYPE, &type, sizeof(type))) && g_wantMica;
  }
  if (build >= 22000) {
    // Windows 11: the caption (and the frame DWM draws its buttons on) in the theme colour.
    // With Mica: the default (DWMWA_COLOR_DEFAULT), or DWM paints the caption strip over Mica.
    COLORREF caption = g_mica ? DWMWA_COLOR_DEFAULT : themeColor();
    COLORREF text = g_mica ? DWMWA_COLOR_DEFAULT : g_day ? RGB(0x24, 0x1c, 0x2b) : RGB(0xee, 0xe9, 0xf3);
    g_captionHr = DwmSetWindowAttribute(g_wnd, DWMWA_CAPTION_COLOR, &caption, sizeof(caption));
    DwmSetWindowAttribute(g_wnd, DWMWA_TEXT_COLOR, &text, sizeof(text));
  }
  HBRUSH old = g_bgBrush;
  g_bgBrush = CreateSolidBrush(themeColor());
  SetClassLongPtrW(g_wnd, GCLP_HBRBACKGROUND, (LONG_PTR)g_bgBrush);
  if (old) DeleteObject(old);
  ComPtr<ICoreWebView2Controller2> c2;
  COLORREF c = themeColor();
  if (g_controller && SUCCEEDED(g_controller.As(&c2))) c2->put_DefaultBackgroundColor({(BYTE)(g_mica ? 0 : 255), GetRValue(c), GetGValue(c), GetBValue(c)});
  themeMenus();
  // Windows 10 repaints the caption only when the frame changes.
  extendFrame();
  SetWindowPos(g_wnd, nullptr, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
  InvalidateRect(g_wnd, nullptr, TRUE);
  logThemeState();
}

/** The page said which theme it shows (or the system's light/dark changed while it follows it).
 *  `shown` (3.5.2): what the page really renders ('day'/'night'). It wins over the registry: with
 *  "Follow the system" the page decides by its own prefers-color-scheme, and when that and the
 *  registry disagree, the page's light top colour was kept as the Night frame (a white bar above a
 *  dark page on every later start) and the caption buttons got the wrong colours. */
static void setTheme(std::wstring pref, const std::wstring& shown = L"") {
  if (pref == L"dark") pref = L"night";  // the page's own words for them (localStorage sara.theme)
  if (pref == L"light") pref = L"day";
  if (pref != L"night" && pref != L"day" && pref != L"system") return;
  bool day = shown == L"day" ? true : shown == L"night" ? false : resolveDay(pref);
  bool changed = pref != g_themePref || day != g_day;
  g_themePref = pref;
  g_day = day;
  if (getPref(L"theme") != pref) setPref(L"theme", pref);
  if (changed) applyTheme();
}

/** The server's page said the colour of its top edge for the theme it shows ("" = it didn't say:
 *  an older server, Sara Classic's colours). */
static void setFrameColor(const std::wstring& hex) {
  COLORREF c = 0;
  bool set = parseHexColor(hex, c);
  int i = g_day ? 1 : 0;
  if (set == g_frameSet[i] && (!set || c == g_frame[i])) return;
  g_frameSet[i] = set;
  if (set) g_frame[i] = c;
  setPref(i ? L"frameDay" : L"frameNight", set ? hexOfColor(c) : L"");
  applyTheme();
}
/** The app's own pages (setup, offline) are Sara Classic's colours; a server page its own. */
static void setFramePageLocal(bool local) {
  if (local == g_framePageLocal) return;
  g_framePageLocal = local;
  if (g_frameSet[g_day ? 1 : 0]) applyTheme();
}

/** The page draws its header in the title strip (or a new page from another place hasn't said so). */
static void setPageTitle(bool on, const std::wstring& origin) {
  g_pageTitleOrigin = on ? origin : L"";
  if (g_pageTitle == on) return;
  g_pageTitle = on;
  layoutWebView();
  if (g_wnd) InvalidateRect(g_wnd, nullptr, TRUE);
  logThemeState();
}
/** "https://host" for server pages, "local" for the app's own pages (data: / about:). */
static std::wstring pageOrigin(const std::wstring& uri) {
  if (uri.rfind(L"data:", 0) == 0 || uri.rfind(L"about:", 0) == 0) return L"local";
  return originOf(uri);
}

/** The page asks for Mica behind it ('mica') or its own solid background ('solid'). */
static void setBackdrop(const std::wstring& b) {
  if (b != L"mica" && b != L"solid") return;
  bool want = b == L"mica" && windowsBuild() >= 22621;
  if (getPref(L"backdrop") != b) setPref(L"backdrop", b);
  if (want == g_wantMica) return;
  g_wantMica = want;
  applyTheme();
}

/** Switches the page-in-the-title-area frame on or off (off: the normal title bar). */
static void setCustomFrame(bool on) {
  if (g_customFrame == on || !g_wnd) return;
  g_customFrame = on;
  extendFrame();
  SetWindowPos(g_wnd, nullptr, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
  layoutWebView();
}

/** The page's view of the window (window.saraShell and <html class="shell-windows">), set before
 *  any page script runs. titlebar: the height in CSS px of the strip the page draws its header in
 *  and marks app-region: drag (0 = Windows draws a normal title bar above the page). controls: the
 *  part of that strip the native caption buttons cover, so the page keeps it free. */
static std::wstring shellScript() {
  int title = g_wantCustomFrame ? kTitlebarDip : 0;
  // Windows 11's caption buttons: 3 × 46 px wide at 100%; the real width is measured once the
  // frame is on, this is the start value.
  int controls = g_wantCustomFrame ? 138 : 0;
  RECT b = captionButtons();
  if (!IsRectEmpty(&b)) controls = MulDiv(b.right - b.left, 96, (int)windowDpi()) + 8;
  // backdrops: what this Windows can show behind a see-through page; backdrop: what it shows now.
  std::wstring backdrops = windowsBuild() >= 22621 ? L"['solid', 'mica']" : L"['solid']";
  std::wstring backdrop = g_wantMica ? L"mica" : L"solid";
  return L"(() => {\n"
         L"  if (window.top !== window) return;\n"
         L"  window.saraShell = { platform: 'windows', titlebar: " + std::to_wstring(title) + L", controls: { side: 'right', width: " + std::to_wstring(controls) +
         L" }, theme: '" + g_themePref + L"', backdrop: '" + backdrop + L"', backdrops: " + backdrops + L", version: '" + kVersion + L"' };\n"
         L"  const mark = () => {\n"
         L"    const d = document.documentElement;\n"
         L"    if (!d) return false;\n"
         L"    d.classList.add('shell-windows');\n"
         L"    d.style.setProperty('--shell-titlebar', window.saraShell.titlebar + 'px');\n"
         L"    d.style.setProperty('--shell-controls-right', window.saraShell.controls.width + 'px');\n"
         L"    return true;\n"
         L"  };\n"
         L"  if (!mark()) new MutationObserver((_, o) => { if (mark()) o.disconnect(); }).observe(document, { childList: true });\n"
         L"})();\n";
}

static void logLine(const std::wstring& line) {
  FILE* f = nullptr;
  if (_wfopen_s(&f, (dataDir() + L"\\desktop.log").c_str(), L"a, ccs=UTF-8") == 0 && f) {
    SYSTEMTIME t;
    GetLocalTime(&t);
    fwprintf(f, L"%04d-%02d-%02d %02d:%02d:%02d %s\n", t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond, line.c_str());
    fclose(f);
  }
}

// LAGFIX: the message loop times every message; a slow one is written to desktop.log (ui-watch.h).
static sarauiwatch::LoopWatch g_loopWatch;
static std::wstring g_balloonTitle, g_balloonBody;
/** Shown from the message loop (calling the shell from inside a WebView2 callback times out). */
static void trayBalloon(const std::wstring& title, const std::wstring& body) {
  g_balloonTitle = title;
  g_balloonBody = body;
  PostMessageW(g_wnd, WM_APP_BALLOON, 0, 0);
}
static void showBalloonNow() {
  const std::wstring& title = g_balloonTitle;
  const std::wstring& body = g_balloonBody;
  g_tray.uFlags = NIF_INFO;
  wcsncpy_s(g_tray.szInfoTitle, title.c_str(), _TRUNCATE);
  wcsncpy_s(g_tray.szInfo, body.empty() ? L" " : body.c_str(), _TRUNCATE);
  // No extra icon: Windows already shows Sara's icon and name on the notification (NIIF_USER with
  // a custom balloon icon fails here with a timeout).
  g_tray.dwInfoFlags = NIIF_NONE;
  g_tray.uTimeout = 10000;
  if (!Shell_NotifyIconW(NIM_MODIFY, &g_tray)) logLine(L"notification failed (" + std::to_wstring(GetLastError()) + L")");
}

static void addTray() {
  g_tray.cbSize = sizeof(g_tray);
  g_tray.hWnd = g_wnd;
  g_tray.uID = kTrayId;
  g_tray.uFlags = NIF_ICON | NIF_MESSAGE | NIF_TIP;
  g_tray.uCallbackMessage = WM_APP_TRAY;
  g_tray.hIcon = (HICON)LoadImageW(g_inst, MAKEINTRESOURCEW(IDI_SARA), IMAGE_ICON, GetSystemMetrics(SM_CXSMICON), GetSystemMetrics(SM_CYSMICON), 0);
  g_tray.hBalloonIcon = (HICON)LoadImageW(g_inst, MAKEINTRESOURCEW(IDI_SARA), IMAGE_ICON, GetSystemMetrics(SM_CXICON), GetSystemMetrics(SM_CYICON), 0);
  if (!g_tray.szTip[0]) wcscpy_s(g_tray.szTip, BRAND_W);
  if (!Shell_NotifyIconW(NIM_ADD, &g_tray)) logLine(L"tray icon failed (" + std::to_wstring(GetLastError()) + L")");
}

// ---------- Phase 75 stage 2: the quick-ask window, its shortcut, "Now" and her face ----------
// The quick-ask page (desktop/shared/quick-ask.html, RCDATA IDR_QUICKASK) is answered by this app at
// <server>/__sara_desktop/quick-ask (WebResourceRequested), in a second web view on the SAME WebView2
// environment and profile as the main window. It is therefore same-origin with the server and uses
// the sign-in the main window has (a household member's own, too). It also polls the server for
// her mood, face and "Now" (asked every 45 s while the app runs, sooner on /api/events) and tells
// the app, which shows them in the tray menu and tooltip.
static const wchar_t* kQuickClass = L"SaraQuickAsk";
static const wchar_t* kQuickPath = L"/__sara_desktop/quick-ask";
static const int kQuickWidthDip = 640;
static HWND g_qa;                                // the quick-ask window (hidden when not in use)
static ComPtr<ICoreWebView2Controller> g_qaCtl;
static ComPtr<ICoreWebView2> g_qaWeb;
static std::wstring g_qaServer;                  // the server the quick-ask page was made for
static bool g_qaReady = false;                   // the page said it's there
static bool g_qaWantShow = false;                // shown as soon as it's ready
static bool g_qaAcrylic = false;                 // Windows 11's acrylic behind it
static DWORD g_qaShownAt = 0;
static int g_qaHeightDip = 132;
static bool g_qaCreating = false;

struct NowItem {
  std::wstring kind, id, conv, text;  // kind: job | approval
};
struct NowState {
  bool online = false, signedIn = false, demo = false, always = false;  // always: W0.5, Always allow everything is on
  std::wstring name = L"Sara", mood;
  std::vector<NowItem> items;
};
static NowState g_now;
static std::vector<NowItem> g_menuNow;            // what the open tray menu shows (stable ids)
static std::vector<BYTE> g_facePng;               // her face as the page drew it (64 px, round)
static HBITMAP g_faceBmp = nullptr;
static int g_faceBmpSize = 0;

// The shortcut: a few combinations that don't clash with Windows' own (Win+Shift+S is the snipping
// tool, Alt+Space the window menu), or off. Kept in desktop.ini (quickAskShortcut).
struct Shortcut {
  const wchar_t* id;
  const wchar_t* label;
  UINT mods;
  UINT vk;
};
static const Shortcut kShortcuts[] = {
    {L"alt+shift+s", L"Alt+Shift+S", MOD_ALT | MOD_SHIFT, 'S'},
    {L"ctrl+alt+s", L"Ctrl+Alt+S", MOD_CONTROL | MOD_ALT, 'S'},
    {L"ctrl+shift+space", L"Ctrl+Shift+Space", MOD_CONTROL | MOD_SHIFT, VK_SPACE},
    {L"ctrl+alt+space", L"Ctrl+Alt+Space", MOD_CONTROL | MOD_ALT, VK_SPACE},
    {L"alt+shift+a", L"Alt+Shift+A", MOD_ALT | MOD_SHIFT, 'A'},
};
static bool g_shortcutTaken = false;  // another app already uses it (RegisterHotKey failed)
static std::wstring shortcutId() {
  std::wstring id = getPref(L"quickAskShortcut", L"alt+shift+s");
  if (id == L"off") return id;
  for (auto& s : kShortcuts)
    if (id == s.id) return id;
  return L"alt+shift+s";
}
static const Shortcut* currentShortcut() {
  std::wstring id = shortcutId();
  for (auto& s : kShortcuts)
    if (id == s.id) return &s;
  return nullptr;
}
static std::wstring shortcutLabel() {
  const Shortcut* s = currentShortcut();
  return s ? s->label : L"";
}
static void notifyPlain(const std::wstring& title, const std::wstring& body);
/** (Re)registers the shortcut; a clash with another app is said once, in plain words. */
static void registerShortcut(bool tell) {
  if (!g_wnd) return;
  UnregisterHotKey(g_wnd, kHotkeyId);
  g_shortcutTaken = false;
  const Shortcut* s = currentShortcut();
  if (!s) return;
  if (!RegisterHotKey(g_wnd, kHotkeyId, s->mods | MOD_NOREPEAT, s->vk)) {
    g_shortcutTaken = true;
    logLine(std::wstring(L"quick ask: ") + s->label + L" is used by another app (" + std::to_wstring(GetLastError()) + L")");
    if (tell) {
      g_pendingConv.clear();
      notifyPlain(L"Choose another shortcut for Ask Sara", std::wstring(s->label) + L" is already used by another app. Right-click the " BRAND_W L" icon next to the clock → Quick ask shortcut to pick another one.");
    }
  }
}
static bool setShortcut(const std::wstring& id) {
  bool known = id == L"off";
  for (auto& s : kShortcuts) known = known || id == s.id;
  if (!known) return false;
  setPref(L"quickAskShortcut", id);
  registerShortcut(true);
  return true;
}
static std::wstring shortcutsJson() {
  std::wstring out = L"[";
  for (auto& s : kShortcuts) out += std::wstring(out.size() > 1 ? L"," : L"") + L"{\"id\":\"" + s.id + L"\",\"label\":\"" + s.label + L"\"}";
  return out + L",{\"id\":\"off\",\"label\":\"Off\"}]";
}

/** The page, from the program's own resources (UTF-8). */
static std::string quickAskHtml() {
  HRSRC r = FindResourceW(g_inst, MAKEINTRESOURCEW(IDR_QUICKASK), RT_RCDATA);
  HGLOBAL g = r ? LoadResource(g_inst, r) : nullptr;
  const char* p = g ? static_cast<const char*>(LockResource(g)) : nullptr;
  return p ? std::string(p, SizeofResource(g_inst, r)) : std::string("<!doctype html><p>Quick ask is missing from this build.</p>");
}

// ---------- Phase 87: Sara's hands on this computer (src/hands.cpp, docs/design/COMPUTER_USE.md) ----------
// Per server: "Let Sara use this computer" (handsOn), its hands token (DPAPI, this Windows user only),
// the device id and "Screenshots only to models on this computer". Off until the owner switches it on
// in Settings → Computer use (the page gets the token from the server after confirming it's them).
static std::wstring handsSection() { return L"server." + g_profile; }
static bool handsOn() { return !g_profile.empty() && getIni(handsSection(), L"handsOn") == L"1"; }
static std::string pageAgentJs() {
  HRSRC r = FindResourceW(g_inst, MAKEINTRESOURCEW(IDR_PAGEAGENT), RT_RCDATA);
  HGLOBAL g = r ? LoadResource(g_inst, r) : nullptr;
  const char* p = g ? static_cast<const char*>(LockResource(g)) : nullptr;
  std::string s = p ? std::string(p, SizeofResource(g_inst, r)) : std::string();
  while (!s.empty() && (s.back() == '\n' || s.back() == '\r' || s.back() == ' ' || s.back() == ';')) s.pop_back();
  return s;
}
static std::wstring computerName() {
  wchar_t n[256];
  DWORD len = 256;
  if (GetComputerNameExW(ComputerNamePhysicalDnsHostname, n, &len)) return n;
  return L"this computer";
}
/** Phase 88: Downloads\\Sara (test runs: a folder in their own data folder). */
static std::wstring handsDownloads() {
  std::wstring dir;
  if (testRun()) dir = dataDir() + L"\\hands-downloads";
  else {
    wchar_t* p = nullptr;
    if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_Downloads, 0, nullptr, &p))) dir = std::wstring(p) + L"\\Sara";
    CoTaskMemFree(p);
  }
  if (!dir.empty()) CreateDirectoryW(dir.c_str(), nullptr);
  return dir;
}
static std::wstring handsBrowserProfile() {
  std::wstring dir = dataDir() + L"\\hands-browser";
  CreateDirectoryW(dir.c_str(), nullptr);
  return dir + L"\\" + (g_profile.empty() ? L"s1" : g_profile);
}
/** Phase 91: "Lock again after … idle minutes" (5, 15, 30 or 60; 15 by default). */
static int pmRelockMinutes() {
  int n = _wtoi(getIni(handsSection(), L"pmRelockMinutes").c_str());
  return n == 5 || n == 15 || n == 30 || n == 60 ? n : 15;
}
/** Phase 91: the ini key of a password manager's on/off choice. */
static const wchar_t* pmKey(const std::wstring& id) { return id == L"bitwarden" ? L"pmBitwarden" : id == L"1password" ? L"pm1password" : id == L"keepassxc" ? L"pmKeepassxc" : nullptr; }
/** Phase 91: the person picks the KeePassXC database Sara may unlock (the app's own Open window). */
static std::wstring pickKeepassDb() {
  wchar_t file[MAX_PATH] = L"";
  OPENFILENAMEW ofn{sizeof(ofn)};
  ofn.hwndOwner = g_wnd;
  ofn.lpstrFilter = L"KeePass database (*.kdbx)\0*.kdbx\0All files\0*.*\0";
  ofn.lpstrFile = file;
  ofn.nMaxFile = MAX_PATH;
  ofn.lpstrTitle = L"Choose the KeePassXC database Sara may use";
  ofn.Flags = OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR | OFN_HIDEREADONLY;
  return GetOpenFileNameW(&ofn) ? std::wstring(file) : std::wstring();
}
/** Phase 90 (CU4): the saved logins of the Sara browser: %LOCALAPPDATA%\\Sara\\logins.dat (test runs: their own folder). */
static std::wstring loginsFile() { return dataDir() + L"\\logins.dat"; }
/** Phase 92: a multi-line value on one ini line (\n and \\ escaped). */
static std::wstring escapeLines(const std::wstring& v) {
  std::wstring o;
  for (wchar_t c : v) {
    if (c == L'\\') o += L"\\\\";
    else if (c == L'\n') o += L"\\n";
    else if (c != L'\r') o += c;
  }
  return o;
}
static std::wstring unescapeLines(const std::wstring& v) {
  std::wstring o;
  for (size_t i = 0; i < v.size(); i++) {
    if (v[i] == L'\\' && i + 1 < v.size()) {
      o += v[i + 1] == L'n' ? L'\n' : v[i + 1];
      i++;
    } else o += v[i];
  }
  return o;
}
// 3.5.x: "Which folders" for Files (read only): three (Desktop, Documents, Downloads), picked (those and folders
// chosen with the folder picker, full paths one per line in handsFilesFolders), home (the whole user folder) or
// drives (all fixed drives). The server only ever hears the folders' names (hands-files.cpp rootsJson).
static int filesScopeOf(const std::wstring& v) { return v == L"picked" ? 1 : v == L"home" ? 2 : v == L"drives" ? 3 : 0; }
static std::vector<std::wstring> filesFolders() {
  std::vector<std::wstring> out;
  std::wstring all = unescapeLines(getIni(handsSection(), L"handsFilesFolders")), cur;
  for (size_t i = 0; i <= all.size(); i++) {
    if (i == all.size() || all[i] == L'\n') {
      if (!cur.empty() && out.size() < 20) out.push_back(cur);
      cur.clear();
    } else cur += all[i];
  }
  return out;
}
static void saveFilesFolders(const std::vector<std::wstring>& v) {
  std::wstring all;
  for (auto& f : v) all += (all.empty() ? L"" : L"\n") + f;
  setIni(handsSection(), L"handsFilesFolders", escapeLines(all));
}
static void filesRootsSync() { sarahands::setFileRoots(filesScopeOf(getIni(handsSection(), L"handsFilesScope")), filesFolders()); }
static std::wstring folderLeaf(std::wstring p) {
  while (p.size() > 3 && (p.back() == L'\\' || p.back() == L'/')) p.pop_back();
  size_t s = p.find_last_of(L"\\/");
  return s == std::wstring::npos ? p : p.substr(s + 1);
}
static std::wstring pickFilesFolder() {
  Microsoft::WRL::ComPtr<IFileOpenDialog> dlg;
  if (FAILED(CoCreateInstance(CLSID_FileOpenDialog, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&dlg)))) return L"";
  DWORD o = 0;
  dlg->GetOptions(&o);
  dlg->SetOptions(o | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST);
  dlg->SetTitle(L"Choose a folder Sara may read (read only)");
  if (dlg->Show(g_wnd) != S_OK) return L"";
  Microsoft::WRL::ComPtr<IShellItem> item;
  wchar_t* p = nullptr;
  std::wstring out;
  if (SUCCEEDED(dlg->GetResult(&item)) && SUCCEEDED(item->GetDisplayName(SIGDN_FILESYSPATH, &p))) out = p;
  CoTaskMemFree(p);
  return out;
}
/** The picked folders for the page: their names only (the page and the server never get the paths). */
static std::wstring filesFoldersJson() {
  std::wstring o = L"[";
  for (auto& f : filesFolders()) o += (o.size() > 1 ? L"," : L"") + (L"\"" + jsonEscape(folderLeaf(f)) + L"\"");
  return o + L"]";
}
/** 3.5: "ask" / "task" (default) / "always" → 0 / 1 / 2. */
static int runLevelOf(const std::wstring& v) { return v == L"ask" ? 0 : v == L"always" ? 2 : 1; }
/** 3.5: the command choices, as kept here, to the hands. */
static void runSync() { sarahands::setRun(getIni(handsSection(), L"handsRun") == L"1", runLevelOf(getIni(handsSection(), L"handsRunLevel")), getIni(handsSection(), L"handsRunReadOnly") == L"1"); }
/** Starts or stops the hands for the server in use, as its settings say. */
static void handsSync() {
  if (!handsOn() || g_server.empty()) return sarahands::stop();
  std::string token = sarahands::unprotect(getIni(handsSection(), L"handsToken"));
  if (token.rfind("sara_hands.", 0) != 0) return sarahands::stop();
  sarahands::Host h;
  h.server = g_server;
  h.token = token;
  h.computer = computerName();
  h.profileDir = handsBrowserProfile();
  h.pageAgent = pageAgentJs();
  h.appVersion = std::wstring(L"Sara for Windows ") + kVersion;
  h.localOnly = getIni(handsSection(), L"handsLocalOnly") == L"1";
  // Phase 88: her actions: takeover choice, Downloads\Sara, the local log, token renewal, TEST label.
  h.keepControl = getIni(handsSection(), L"handsTakeover") == L"keep";
  h.desktopLevel = getIni(handsSection(), L"handsDesktopLevel") == L"ask" ? 0 : getIni(handsSection(), L"handsDesktopLevel") == L"always" ? 2 : 1;
  h.walkAway = getIni(handsSection(), L"handsWalkAway") == L"1";
  // Phase 92: "The whole screen" (look only) and the person's own hidden windows.
  h.desktopOn = getIni(handsSection(), L"handsDesktop") == L"1";
  h.blockExtra = toUtf8(unescapeLines(getIni(handsSection(), L"handsBlockExtra")));
  // 3.4.x: "Files" (read only, off by default). Test runs: Desktop/Documents/Downloads inside SARA_FILES_TEST_ROOT.
  h.filesOn = getIni(handsSection(), L"handsFiles") == L"1";
  h.filesScope = filesScopeOf(getIni(handsSection(), L"handsFilesScope"));
  h.filesFolders = filesFolders();
  // 3.5 (PC tools): commands here (off by default), their approvals, the read-only list (off by default).
  h.runOn = getIni(handsSection(), L"handsRun") == L"1";
  h.runLevel = runLevelOf(getIni(handsSection(), L"handsRunLevel"));
  h.runReadOnly = getIni(handsSection(), L"handsRunReadOnly") == L"1";
  if (testRun()) {
    wchar_t root[MAX_PATH];
    if (GetEnvironmentVariableW(L"SARA_FILES_TEST_ROOT", root, MAX_PATH) > 0) h.filesTestRoot = root;
    if (GetEnvironmentVariableW(L"SARA_TABS_TEST_PID", root, MAX_PATH) > 0) h.tabsTestPid = (unsigned long)_wtoi(root);
  }
  h.downloadsDir = handsDownloads();
  h.logFile = dataDir() + L"\\hands-log.txt";
  h.expiresAt = toUtf8(getIni(handsSection(), L"handsExpires"));
  h.testLabel = testRun();
  // Phase 90: saved logins (DPAPI, this Windows user only) and Windows Hello before each use.
  h.loginsFile = loginsFile();
  h.loginsVerify = getIni(handsSection(), L"loginsVerify") == L"1";
  // Phase 91: the password managers the owner turned on here (after the warning), KeePassXC's database
  // and the idle minutes. Test builds may shorten the idle time for the conformance check.
  h.pmOn[0] = getIni(handsSection(), L"pmBitwarden") == L"1";
  h.pmOn[1] = getIni(handsSection(), L"pm1password") == L"1";
  h.pmOn[2] = getIni(handsSection(), L"pmKeepassxc") == L"1";
  h.keepassDb = getIni(handsSection(), L"pmKeepassDb");
  h.pmRelockMinutes = pmRelockMinutes();
#ifdef SARA_TEST_HOOKS
  {
    wchar_t idle[16];
    if (testRun() && GetEnvironmentVariableW(L"SARA_PM_IDLE_SECONDS", idle, 16) > 0) h.pmIdleSeconds = _wtoi(idle);
  }
#endif
  // 3.5.1: after each op (its cards, its pictures) and when the badge goes, the page in front gets the keyboard back.
  h.onFocusBack = [] { if (g_wnd) PostMessageW(g_wnd, WM_APP_FOCUSPAGE, 0, 0); };
  std::wstring section = handsSection();
  h.onToken = [section](const std::string& tok, const std::string& exp) {
    std::wstring sealed = sarahands::protect(tok);
    if (sealed.empty()) return;
    setIni(section, L"handsToken", sealed);
    setIni(section, L"handsExpires", fromUtf8(exp));
  };
  h.log = [](const std::wstring& line) {
    static std::mutex m;
    std::lock_guard<std::mutex> l(m);
    logLine(line);
  };
  sarahands::start(h);
}
static void handsOff() {
  sarahands::stop();
  for (const wchar_t* k : {L"handsOn", L"handsToken", L"handsId", L"handsExpires"}) setIni(handsSection(), k, L"");
}
static std::wstring handsPrefsJson() {
  return std::wstring(L",\"handsSupported\":true,\"handsOptIn\":") + (handsOn() ? L"true" : L"false") + L",\"handsLocalOnly\":" + (getIni(handsSection(), L"handsLocalOnly") == L"1" ? L"true" : L"false") +
         L",\"handsConnected\":" + (sarahands::connected() ? L"true" : L"false") + L",\"handsDeviceId\":\"" + jsonEscape(getIni(handsSection(), L"handsId")) + L"\",\"handsError\":\"" +
         jsonEscape(sarahands::lastError()) + L"\",\"handsBrowser\":" + (sarahands::browserPath().empty() ? L"false" : L"true") + L",\"computerName\":\"" + jsonEscape(computerName()) + L"\"" +
         L",\"handsDesktopLevel\":\"" + (getIni(handsSection(), L"handsDesktopLevel").empty() ? L"task" : getIni(handsSection(), L"handsDesktopLevel")) + L"\",\"handsTakeover\":\"" + (getIni(handsSection(), L"handsTakeover") == L"keep" ? L"keep" : L"pause") + L"\",\"handsWalkAway\":" + (getIni(handsSection(), L"handsWalkAway") == L"1" ? L"true" : L"false") + L",\"handsHotkey\":\"" + jsonEscape(sarahands::hotkeyLabel()) + L"\"" +
         L",\"handsFilesSupported\":true,\"handsFiles\":" + (getIni(handsSection(), L"handsFiles") == L"1" ? L"true" : L"false") +
         L",\"handsFilesScopeSupported\":true,\"handsFilesScope\":\"" + std::wstring(filesScopeOf(getIni(handsSection(), L"handsFilesScope")) == 1 ? L"picked" : filesScopeOf(getIni(handsSection(), L"handsFilesScope")) == 2 ? L"home" : filesScopeOf(getIni(handsSection(), L"handsFilesScope")) == 3 ? L"drives" : L"three") + L"\",\"handsFilesFolders\":" + filesFoldersJson() +
         L",\"handsRunSupported\":true,\"handsRun\":" + (getIni(handsSection(), L"handsRun") == L"1" ? L"true" : L"false") + L",\"handsRunLevel\":\"" + (getIni(handsSection(), L"handsRunLevel").empty() ? L"task" : getIni(handsSection(), L"handsRunLevel")) + L"\",\"handsRunReadOnly\":" + (getIni(handsSection(), L"handsRunReadOnly") == L"1" ? L"true" : L"false") +
         L",\"loginsSupported\":true,\"loginsVerify\":" + (getIni(handsSection(), L"loginsVerify") == L"1" ? L"true" : L"false") +
         L",\"pmSupported\":true" +
         // Phase 92: the whole screen (Windows needs no extra permission to look, so no handsPerms here).
         L",\"handsDesktopSupported\":true,\"handsDesktop\":" + (getIni(handsSection(), L"handsDesktop") == L"1" ? L"true" : L"false") + L",\"handsBlockExtra\":\"" + jsonEscape(unescapeLines(getIni(handsSection(), L"handsBlockExtra"))) + L"\"";
}

// Her face for the tray menu: the page's PNG, decoded and scaled with WIC (premultiplied alpha).
static std::vector<BYTE> base64Decode(const std::string& b64) {
  DWORD n = 0;
  if (!CryptStringToBinaryA(b64.c_str(), (DWORD)b64.size(), CRYPT_STRING_BASE64, nullptr, &n, nullptr, nullptr) || n == 0 || n > 512 * 1024) return {};
  std::vector<BYTE> out(n);
  if (!CryptStringToBinaryA(b64.c_str(), (DWORD)b64.size(), CRYPT_STRING_BASE64, out.data(), &n, nullptr, nullptr)) return {};
  out.resize(n);
  return out;
}
static HBITMAP bitmapFromPng(const std::vector<BYTE>& png, int size) {
  if (png.empty() || size <= 0) return nullptr;
  ComPtr<IWICImagingFactory> f;
  ComPtr<IWICStream> st;
  ComPtr<IWICBitmapDecoder> dec;
  ComPtr<IWICBitmapFrameDecode> frame;
  ComPtr<IWICBitmapScaler> sc;
  ComPtr<IWICFormatConverter> cv;
  if (FAILED(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&f))) || FAILED(f->CreateStream(&st)) ||
      FAILED(st->InitializeFromMemory(const_cast<BYTE*>(png.data()), (DWORD)png.size())) || FAILED(f->CreateDecoderFromStream(st.Get(), nullptr, WICDecodeMetadataCacheOnLoad, &dec)) ||
      FAILED(dec->GetFrame(0, &frame)) || FAILED(f->CreateBitmapScaler(&sc)) || FAILED(sc->Initialize(frame.Get(), (UINT)size, (UINT)size, WICBitmapInterpolationModeFant)) ||
      FAILED(f->CreateFormatConverter(&cv)) || FAILED(cv->Initialize(sc.Get(), GUID_WICPixelFormat32bppPBGRA, WICBitmapDitherTypeNone, nullptr, 0, WICBitmapPaletteTypeCustom)))
    return nullptr;
  BITMAPINFO bi{};
  bi.bmiHeader.biSize = sizeof(bi.bmiHeader);
  bi.bmiHeader.biWidth = size;
  bi.bmiHeader.biHeight = -size;  // top-down
  bi.bmiHeader.biPlanes = 1;
  bi.bmiHeader.biBitCount = 32;
  bi.bmiHeader.biCompression = BI_RGB;
  void* bits = nullptr;
  HBITMAP bmp = CreateDIBSection(nullptr, &bi, DIB_RGB_COLORS, &bits, nullptr, 0);
  if (!bmp) return nullptr;
  if (FAILED(cv->CopyPixels(nullptr, (UINT)size * 4, (UINT)(size * size * 4), static_cast<BYTE*>(bits)))) {
    DeleteObject(bmp);
    return nullptr;
  }
  return bmp;
}
/** Cached per server address (face-<host_port>.png), so the menu shows her face from the first click after a start. */
static std::wstring faceCachePath() {
  std::wstring host;
  for (wchar_t c : hostOfUrl(g_server)) host += iswalnum(c) || c == L'.' || c == L'-' ? c : L'_';
  return dataDir() + L"\\face-" + (host.empty() ? L"none" : host.substr(0, 100)) + L".png";
}
static void loadCachedFace() {
  g_facePng.clear();
  if (g_faceBmp) DeleteObject(g_faceBmp);
  g_faceBmp = nullptr;
  FILE* f = nullptr;
  if (_wfopen_s(&f, faceCachePath().c_str(), L"rb") != 0 || !f) return;
  BYTE buf[8192];
  size_t n;
  while ((n = fread(buf, 1, sizeof(buf), f)) > 0 && g_facePng.size() < 512 * 1024) g_facePng.insert(g_facePng.end(), buf, buf + n);
  fclose(f);
}
static HBITMAP faceBitmap() {
  int size = MulDiv(28, (int)(g_wnd ? GetDpiForWindow(g_wnd) : 96), 96);
  if (g_faceBmp && g_faceBmpSize == size) return g_faceBmp;
  if (g_faceBmp) DeleteObject(g_faceBmp);
  g_faceBmp = bitmapFromPng(g_facePng, size);
  g_faceBmpSize = size;
  return g_faceBmp;
}

// ---------- 3.5.2: her face as the app's icon (docs/desktop.md → Her face as the app's icon) ----------
// The server says which picture is the companion's face (/api/session → face: kind, src, tag); the
// quick-ask page draws it at 256 px with the sign-in and hands it over ({a:'state', icon}), or says
// 'builtin' (Sara with her own default look: the app's own icon stays). Cached per server
// (icon-<host>.png), so the next start shows it at once; another server switches it. Made from it:
// the window's icons (WM_SETICON), the tray icon and its dot variants, the notifications' icon (the
// AUMID's IconUri), a .ico for the taskbar (the window's relaunch icon) and the app's own Start-menu /
// desktop / taskbar-pin shortcut (only one that points at this exe with this app's AUMID).
static std::vector<BYTE> g_iconPng;
static HICON g_winBig = nullptr, g_winSmall = nullptr;
static std::wstring g_iconIco;  // the generated .ico in use ("" = the built-in icon)
// Ownicon: the server's monogram (her initial) fills the icon: no closer face crop at small sizes.
static bool g_iconFull = false;
static bool g_relaunchSet = false;

static std::wstring serverTag() {
  std::wstring host;
  for (wchar_t c : hostOfUrl(g_server)) host += iswalnum(c) || c == L'.' || c == L'-' ? c : L'_';
  return host.empty() ? L"none" : host.substr(0, 100);
}
static std::wstring iconCachePath() { return dataDir() + L"\\icon-" + serverTag() + L".png"; }
/** Her name as the page last said it for this server (window title, tray, notifications). */
static std::wstring companionName() {
  if (!g_now.name.empty() && g_now.name != L"Sara") return g_now.name;
  std::wstring n = getPref((L"name-" + serverTag()).c_str());
  return n.empty() ? L"Sara" : n.substr(0, 60);
}
static std::wstring fnvHex(const std::vector<BYTE>& b) {
  uint32_t h = 2166136261u;
  for (BYTE c : b) h = (h ^ c) * 16777619u;
  wchar_t s[12];
  swprintf_s(s, L"%08x", h);
  return s;
}
static std::vector<BYTE> readAll(const std::wstring& path, size_t max) {
  std::vector<BYTE> out;
  FILE* f = nullptr;
  if (_wfopen_s(&f, path.c_str(), L"rb") != 0 || !f) return out;
  BYTE buf[8192];
  size_t n;
  while ((n = fread(buf, 1, sizeof(buf), f)) > 0 && out.size() < max) out.insert(out.end(), buf, buf + n);
  fclose(f);
  return out;
}
static bool writeAll(const std::wstring& path, const std::vector<BYTE>& b) {
  FILE* f = nullptr;
  if (_wfopen_s(&f, path.c_str(), L"wb") != 0 || !f) return false;
  bool ok = fwrite(b.data(), 1, b.size(), f) == b.size();
  fclose(f);
  return ok;
}
static bool isPng(const std::vector<BYTE>& b) { return b.size() > 8 && b[1] == 'P' && b[2] == 'N' && b[3] == 'G'; }

/** The PNG at size×size as straight BGRA; small sizes show a closer crop of the face (as sara.ico). */
static bool faceBgra(const std::vector<BYTE>& png, int size, std::vector<BYTE>& out) {
  ComPtr<IWICImagingFactory> f;
  ComPtr<IWICStream> st;
  ComPtr<IWICBitmapDecoder> dec;
  ComPtr<IWICBitmapFrameDecode> frame;
  ComPtr<IWICBitmapClipper> clip;
  ComPtr<IWICBitmapScaler> sc;
  ComPtr<IWICFormatConverter> cv;
  UINT w = 0, h = 0;
  if (png.empty() || size <= 0 || FAILED(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&f))) || FAILED(f->CreateStream(&st)) ||
      FAILED(st->InitializeFromMemory(const_cast<BYTE*>(png.data()), (DWORD)png.size())) || FAILED(f->CreateDecoderFromStream(st.Get(), nullptr, WICDecodeMetadataCacheOnLoad, &dec)) ||
      FAILED(dec->GetFrame(0, &frame)) || FAILED(frame->GetSize(&w, &h)) || w < 8 || h < 8)
    return false;
  IWICBitmapSource* src = frame.Get();
  if (size <= 48 && !g_iconFull) {
    WICRect r{(INT)(w * 12 / 100), (INT)(h * 6 / 100), (INT)(w * 76 / 100), (INT)(h * 76 / 100)};
    if (SUCCEEDED(f->CreateBitmapClipper(&clip)) && SUCCEEDED(clip->Initialize(frame.Get(), &r))) src = clip.Get();
  }
  if (FAILED(f->CreateBitmapScaler(&sc)) || FAILED(sc->Initialize(src, (UINT)size, (UINT)size, WICBitmapInterpolationModeHighQualityCubic)) || FAILED(f->CreateFormatConverter(&cv)) ||
      FAILED(cv->Initialize(sc.Get(), GUID_WICPixelFormat32bppBGRA, WICBitmapDitherTypeNone, nullptr, 0, WICBitmapPaletteTypeCustom)))
    return false;
  out.assign((size_t)size * size * 4, 0);
  return SUCCEEDED(cv->CopyPixels(nullptr, (UINT)size * 4, (UINT)out.size(), out.data()));
}
static HICON iconFromBgra(const std::vector<BYTE>& px, int size) {
  BITMAPV5HEADER bi{};
  bi.bV5Size = sizeof(bi);
  bi.bV5Width = size;
  bi.bV5Height = -size;
  bi.bV5Planes = 1;
  bi.bV5BitCount = 32;
  bi.bV5Compression = BI_BITFIELDS;
  bi.bV5RedMask = 0x00FF0000;
  bi.bV5GreenMask = 0x0000FF00;
  bi.bV5BlueMask = 0x000000FF;
  bi.bV5AlphaMask = 0xFF000000;
  void* bits = nullptr;
  HDC dc = GetDC(nullptr);
  HBITMAP color = CreateDIBSection(dc, reinterpret_cast<BITMAPINFO*>(&bi), DIB_RGB_COLORS, &bits, nullptr, 0);
  ReleaseDC(nullptr, dc);
  if (!color) return nullptr;
  memcpy(bits, px.data(), px.size());
  HBITMAP mask = CreateBitmap(size, size, 1, 1, nullptr);
  ICONINFO ii{TRUE, 0, 0, mask, color};
  HICON out = CreateIconIndirect(&ii);
  DeleteObject(mask);
  DeleteObject(color);
  return out;
}
/** Her face as an icon of this size (nullptr: none, use the built-in one). */
static HICON faceIcon(int size) {
  std::vector<BYTE> px;
  return !g_iconPng.empty() && faceBgra(g_iconPng, size, px) ? iconFromBgra(px, size) : nullptr;
}
/** A new icon for the tray / title strip: her face, else the built-in one (the caller destroys it). */
static HICON baseIcon(int size) {
  if (HICON h = faceIcon(size)) return h;
  return (HICON)LoadImageW(g_inst, MAKEINTRESOURCEW(IDI_SARA), IMAGE_ICON, size, size, 0);
}
static std::vector<BYTE> pngOfBgra(const std::vector<BYTE>& px, int size) {
  ComPtr<IWICImagingFactory> f;
  ComPtr<IWICBitmap> bmp;
  ComPtr<IStream> mem;
  ComPtr<IWICBitmapEncoder> enc;
  ComPtr<IWICBitmapFrameEncode> frame;
  std::vector<BYTE> out;
  if (FAILED(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&f))) ||
      FAILED(f->CreateBitmapFromMemory((UINT)size, (UINT)size, GUID_WICPixelFormat32bppBGRA, (UINT)size * 4, (UINT)px.size(), const_cast<BYTE*>(px.data()), &bmp)) ||
      FAILED(CreateStreamOnHGlobal(nullptr, TRUE, &mem)) || FAILED(f->CreateEncoder(GUID_ContainerFormatPng, nullptr, &enc)) || FAILED(enc->Initialize(mem.Get(), WICBitmapEncoderNoCache)) ||
      FAILED(enc->CreateNewFrame(&frame, nullptr)) || FAILED(frame->Initialize(nullptr)) || FAILED(frame->WriteSource(bmp.Get(), nullptr)) || FAILED(frame->Commit()) || FAILED(enc->Commit()))
    return out;
  HGLOBAL g = nullptr;
  if (FAILED(GetHGlobalFromStream(mem.Get(), &g))) return out;
  STATSTG ss{};
  mem->Stat(&ss, STATFLAG_NONAME);
  if (void* p = GlobalLock(g)) {
    out.assign(static_cast<BYTE*>(p), static_cast<BYTE*>(p) + (size_t)ss.cbSize.QuadPart);
    GlobalUnlock(g);
  }
  return out;
}
/** A .ico with PNG frames (16…256 px) for the taskbar and the shortcut. */
static bool writeFaceIco(const std::wstring& path) {
  const int sizes[] = {16, 20, 24, 32, 40, 48, 64, 128, 256};
  std::vector<std::vector<BYTE>> frames;
  for (int s : sizes) {
    std::vector<BYTE> px;
    if (!faceBgra(g_iconPng, s, px)) return false;
    frames.push_back(pngOfBgra(px, s));
    if (frames.back().empty()) return false;
  }
  std::vector<BYTE> ico(6 + 16 * frames.size());
  auto put16 = [&](size_t at, uint16_t v) { ico[at] = (BYTE)v; ico[at + 1] = (BYTE)(v >> 8); };
  auto put32 = [&](size_t at, uint32_t v) { for (int i = 0; i < 4; i++) ico[at + i] = (BYTE)(v >> (8 * i)); };
  put16(2, 1);
  put16(4, (uint16_t)frames.size());
  uint32_t offset = (uint32_t)ico.size();
  for (size_t i = 0; i < frames.size(); i++) {
    size_t e = 6 + 16 * i;
    ico[e] = (BYTE)(sizes[i] >= 256 ? 0 : sizes[i]);
    ico[e + 1] = ico[e];
    put16(e + 4, 1);
    put16(e + 6, 32);
    put32(e + 8, (uint32_t)frames[i].size());
    put32(e + 12, offset);
    offset += (uint32_t)frames[i].size();
  }
  for (auto& fr : frames) ico.insert(ico.end(), fr.begin(), fr.end());
  return writeAll(path, ico);
}
/** Removes the earlier generated files of this server (another hash), so the folder doesn't grow. */
static void dropOldIconFiles(const std::wstring& prefix, const std::wstring& ext, const std::wstring& keep) {
  WIN32_FIND_DATAW fd;
  std::wstring dir = dataDir();
  HANDLE h = FindFirstFileW((dir + L"\\" + prefix + L"*" + ext).c_str(), &fd);
  if (h == INVALID_HANDLE_VALUE) return;
  do {
    std::wstring p = dir + L"\\" + fd.cFileName;
    if (_wcsicmp(p.c_str(), keep.c_str()) != 0) DeleteFileW(p.c_str());
  } while (FindNextFileW(h, &fd));
  FindClose(h);
}

/** The taskbar button: the window's relaunch icon, name and command (cleared for the built-in icon). */
static void setRelaunchIcon(const std::wstring& ico) {
  if (!g_wnd) return;
  ComPtr<IPropertyStore> ps;
  if (FAILED(SHGetPropertyStoreForWindow(g_wnd, IID_PPV_ARGS(&ps)))) return;
  auto put = [&](const PROPERTYKEY& k, const std::wstring& v) {
    PROPVARIANT pv;
    PropVariantInit(&pv);
    if (v.empty()) ps->SetValue(k, pv);  // VT_EMPTY removes it
    else if (SUCCEEDED(InitPropVariantFromString(v.c_str(), &pv))) {
      ps->SetValue(k, pv);
      PropVariantClear(&pv);
    }
  };
  if (ico.empty()) {
    if (!g_relaunchSet) return;
    put(PKEY_AppUserModel_RelaunchIconResource, L"");
    put(PKEY_AppUserModel_RelaunchDisplayNameResource, L"");
    put(PKEY_AppUserModel_RelaunchCommand, L"");
    g_relaunchSet = false;
  } else {
    put(PKEY_AppUserModel_ID, aumid());
    put(PKEY_AppUserModel_RelaunchCommand, L"\"" + exePath() + L"\"");
    put(PKEY_AppUserModel_RelaunchDisplayNameResource, companionName());
    put(PKEY_AppUserModel_RelaunchIconResource, ico + L",0");
    g_relaunchSet = true;
  }
  ps->Commit();
}

/** The app's own shortcuts (this exe, this AUMID) show her face (or the built-in icon again). */
static void setShortcutIcons(const std::wstring& ico) {
  std::vector<std::wstring> links;
  if (testRun()) {
#ifdef SARA_TEST_HOOKS
    // Test builds: never the real app's shortcuts; one made for the test (SARA_TEST_SHORTCUT).
    wchar_t t[MAX_PATH];
    if (GetEnvironmentVariableW(L"SARA_TEST_SHORTCUT", t, MAX_PATH) > 0) links.push_back(t);
#endif
  } else {
    for (auto name : kLinkNames) {
      for (auto id : {FOLDERID_Programs, FOLDERID_CommonPrograms, FOLDERID_Desktop}) {
        wchar_t* p = nullptr;
        if (SUCCEEDED(SHGetKnownFolderPath(id, 0, nullptr, &p))) links.push_back(std::wstring(p) + name);
        CoTaskMemFree(p);
      }
      wchar_t* p = nullptr;
      if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_RoamingAppData, 0, nullptr, &p))) links.push_back(std::wstring(p) + L"\\Microsoft\\Internet Explorer\\Quick Launch\\User Pinned\\TaskBar" + name);
      CoTaskMemFree(p);
    }
  }
  std::wstring exe = exePath();
  std::wstring want = ico.empty() ? exe : ico;
  for (auto& lnk : links) {
    if (!fileExists(lnk)) continue;
    ComPtr<IShellLinkW> link;
    ComPtr<IPersistFile> file;
    ComPtr<IPropertyStore> props;
    wchar_t path[MAX_PATH] = L"", icon[MAX_PATH] = L"";
    int index = 0;
    if (FAILED(CoCreateInstance(CLSID_ShellLink, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&link))) || FAILED(link.As(&file)) || FAILED(file->Load(lnk.c_str(), STGM_READWRITE)) ||
        FAILED(link->GetPath(path, MAX_PATH, nullptr, SLGP_RAWPATH)) || _wcsicmp(path, exe.c_str()) != 0)
      continue;  // not this app's
    PROPVARIANT v;
    PropVariantInit(&v);
    bool ours = SUCCEEDED(link.As(&props)) && SUCCEEDED(props->GetValue(PKEY_AppUserModel_ID, &v)) && v.vt == VT_LPWSTR && v.pwszVal && wcscmp(v.pwszVal, aumid()) == 0;
    PropVariantClear(&v);
    if (!ours) continue;
    link->GetIconLocation(icon, MAX_PATH, &index);
    // Back to the built-in icon only from one of ours (a face .ico in the data folder).
    std::wstring mine = dataDir() + L"\\icon-";
    bool fromUs = _wcsnicmp(icon, mine.c_str(), mine.size()) == 0;
    if (ico.empty() ? !fromUs : (_wcsicmp(icon, ico.c_str()) == 0 && index == 0)) continue;
    // The built-in icon: the exe's own (as the installer made it); her face: the generated .ico.
    if (SUCCEEDED(link->SetIconLocation(want.c_str(), 0)) && SUCCEEDED(file->Save(lnk.c_str(), TRUE))) {
      SHChangeNotify(SHCNE_UPDATEITEM, SHCNF_PATHW, lnk.c_str(), nullptr);
      logLine(L"shortcut icon: " + lnk + L" → " + (ico.empty() ? L"the app's own" : ico));
    }
  }
}

static void rebuildTrayIcons();
static std::wstring toastIconPath();
/** Window, tray, notifications, taskbar and shortcut icons for the face now in g_iconPng. */
static void applyCompanionIcon() {
  if (!g_wnd) return;
  UINT dpi = GetDpiForWindow(g_wnd);
  int bigPx = GetSystemMetricsForDpi(SM_CXICON, dpi), smallPx = GetSystemMetricsForDpi(SM_CXSMICON, dpi);
  HICON nb = faceIcon(bigPx), ns = faceIcon(smallPx);
  if (!nb || !ns) {
    if (nb) DestroyIcon(nb);
    if (ns) DestroyIcon(ns);
    nb = ns = nullptr;
    if (!g_iconPng.empty()) logLine(L"her face couldn't be made into an icon: the built-in one stays");
    g_iconPng.clear();
  }
  SendMessageW(g_wnd, WM_SETICON, ICON_BIG, (LPARAM)(nb ? nb : LoadIconW(g_inst, MAKEINTRESOURCEW(IDI_SARA))));
  SendMessageW(g_wnd, WM_SETICON, ICON_SMALL, (LPARAM)(ns ? ns : (HICON)LoadImageW(g_inst, MAKEINTRESOURCEW(IDI_SARA), IMAGE_ICON, smallPx, smallPx, LR_SHARED)));
  if (g_winBig) DestroyIcon(g_winBig);
  if (g_winSmall) DestroyIcon(g_winSmall);
  g_winBig = nb;
  g_winSmall = ns;
  rebuildTrayIcons();
  // Notifications: the AUMID's icon and name (Windows shows them on every toast).
  saratoast::registerApp(aumid(), toastClsidText(), companionName() + (testRun() ? L" (test)" : L""), toastIconPath(), exePath());
  // Taskbar and shortcuts: a .ico named after its content (Explorer caches icons by path).
  std::wstring ico;
  if (!g_iconPng.empty()) {
    ico = dataDir() + L"\\icon-" + serverTag() + L"-" + fnvHex(g_iconPng) + L".ico";
    if (!fileExists(ico) && !writeFaceIco(ico)) ico.clear();
  }
  setRelaunchIcon(ico);
  setShortcutIcons(ico);
  if (ico != g_iconIco) {
    logLine(L"app icon: " + (ico.empty() ? std::wstring(L"the built-in one") : L"her face (" + ico + L")"));
    g_iconIco = ico;
  }
  // The earlier faces of this server (a new look, or back to Sara's own icon).
  dropOldIconFiles(L"icon-" + serverTag() + L"-", L".ico", ico);
  if (ico.empty()) dropOldIconFiles(L"toast-icon-" + serverTag() + L"-", L".png", L"");
  InvalidateRect(g_wnd, nullptr, TRUE);  // the app's own title strip draws the smallPx icon
}
/** At start and after a switch: this server's face as the page last gave it. */
static void loadCachedIcon() {
  g_iconPng = readAll(iconCachePath(), 2 * 1024 * 1024);
  if (!isPng(g_iconPng)) g_iconPng.clear();
  g_iconFull = getPref((L"iconfull-" + serverTag()).c_str()) == L"1";
}
/** {a:'state', icon: 'builtin' | 'data:image/png;base64,…', iconFull} from the quick-ask page. */
static void takeIcon(const std::wstring& icon, bool full) {
  if (icon.empty()) return;  // an older server: nothing said, nothing changes
  if (icon == L"builtin") {
    if (g_iconPng.empty() && g_iconIco.empty()) return;
    g_iconPng.clear();
    DeleteFileW(iconCachePath().c_str());
    return applyCompanionIcon();
  }
  const std::wstring prefix = L"data:image/png;base64,";
  if (icon.rfind(prefix, 0) != 0) return;
  auto png = base64Decode(toUtf8(icon.substr(prefix.size())));
  if (!isPng(png) || (png == g_iconPng && full == g_iconFull)) return;
  g_iconPng = png;
  g_iconFull = full;
  setPref((L"iconfull-" + serverTag()).c_str(), full ? L"1" : L"0");
  writeAll(iconCachePath(), png);
  applyCompanionIcon();
}
/** The window title is her name (the taskbar's and Alt+Tab's label). */
static void applyCompanionName(const std::wstring& name) {
  if (name.empty()) return;
  std::wstring key = L"name-" + serverTag();
  bool changed = getPref(key.c_str()) != name;
  if (changed) setPref(key.c_str(), name);
  std::wstring title = name + (testRun() ? L" (TEST)" : L"");
  wchar_t now[128] = L"";
  if (g_wnd) GetWindowTextW(g_wnd, now, 128);
  if (g_wnd && title != now) SetWindowTextW(g_wnd, title.c_str());
  if (changed && !g_iconPng.empty()) applyCompanionIcon();  // the toast name and the taskbar label
}

/** The tray tooltip: "Sara · relaxed" (+ approvals waiting, + which Sara when there are several). */
static void updateTrayTip() {
  // Ownicon: her name as this server last gave it until the page says (companionName), not "Sara".
  std::wstring tip = g_now.name.empty() || g_now.name == L"Sara" ? companionName() : g_now.name;
  if (!g_now.mood.empty()) tip += L" · " + g_now.mood;
  size_t waiting = 0;
  for (auto& i : g_now.items) waiting += i.kind == L"approval";
  if (waiting) tip += L" · " + std::to_wstring(waiting) + L" waiting for your OK";
  if (profiles().size() > 1 && !g_profile.empty()) tip += L"\n" + loadProfile(g_profile).name;
#ifdef SARA_TEST_HOOKS
  if (tip != g_tray.szTip) logLine(L"tray tooltip: " + tip);  // test builds: the tooltip can't be read from outside
#endif
  wcsncpy_s(g_tray.szTip, tip.c_str(), _TRUNCATE);
  if (g_tray.hWnd) {
    g_tray.uFlags = NIF_TIP;
    Shell_NotifyIconW(NIM_MODIFY, &g_tray);
  }
}

static void postSwitch(const std::wstring& id, const std::wstring& path);
static void notifyApprovals(const std::wstring& lines);
static void notifyReminder(std::map<std::wstring, std::wstring>& m);
static void runToastQueue();
/** {a:'state', …} from the quick-ask page: who she is, her mood and face, and "Now". */
static void takeNow(std::map<std::wstring, std::wstring>& m) {
  NowState n;
  n.online = m[L"online"] == L"true";
  n.signedIn = m[L"signedIn"] == L"true";
  n.demo = m[L"demo"] == L"true";
  n.always = m[L"always"] == L"true";
  if (!m[L"name"].empty()) n.name = m[L"name"].substr(0, 60);
  n.mood = m[L"mood"].substr(0, 40);
  if (!n.online) {
    // Offline for a moment: keep what we knew, say nothing new.
    g_now.online = false;
    return;
  }
  std::wstring lines = m[L"now"];
  size_t start = 0;
  while (start < lines.size() && n.items.size() < kNowMax) {
    size_t end = lines.find(L'\n', start);
    std::wstring line = lines.substr(start, end == std::wstring::npos ? std::wstring::npos : end - start);
    start = end == std::wstring::npos ? lines.size() : end + 1;
    std::vector<std::wstring> f;
    size_t a = 0;
    for (size_t b; (b = line.find(L'\t', a)) != std::wstring::npos; a = b + 1) f.push_back(line.substr(a, b - a));
    f.push_back(line.substr(a));
    if (f.size() == 4 && (f[0] == L"job" || f[0] == L"approval")) n.items.push_back({f[0], f[1], f[2], f[3]});
  }
  std::wstring face = m[L"face"];
  const std::wstring prefix = L"data:image/png;base64,";
  if (face.rfind(prefix, 0) == 0) {
    auto png = base64Decode(toUtf8(face.substr(prefix.size())));
    // LAGFIX: the same face every 5 s while she works: no new bitmap and no file write on this thread.
    if (png.size() > 8 && png[1] == 'P' && png[2] == 'N' && png[3] == 'G' && png != g_facePng) {
      g_facePng = png;
      if (g_faceBmp) DeleteObject(g_faceBmp);
      g_faceBmp = nullptr;
      FILE* f = nullptr;
      if (_wfopen_s(&f, faceCachePath().c_str(), L"wb") == 0 && f) {
        fwrite(png.data(), 1, png.size(), f);
        fclose(f);
      }
    }
  }
  g_now = n;
  // 3.5.2: her name on the window, her face as the app's icon (when the page drew it).
  if (n.signedIn && !n.demo) {
    applyCompanionName(n.name);
    takeIcon(m[L"icon"], m[L"iconFull"] == L"true");
  }
  updateTrayTip();
  // Phase 75 stage 3: approvals waiting → a toast with Allow / Deny (once each); decided ones go away.
  notifyApprovals(n.signedIn && !n.demo ? m[L"asks"] : L"");
  // While a turn runs (an approval can come any moment) ask every 5 s, else every 45 s: the hidden
  // quick-ask page's own timers are slowed down by the web view.
  bool busy = m[L"busy"] == L"true";
  static bool wasBusy = false;
  if (g_wnd && busy != wasBusy) SetTimer(g_wnd, kNowTimer, busy ? 5000 : 45000, nullptr);
  wasBusy = busy;
}

static void layoutQuickAsk() {
  if (!g_qa || !g_qaCtl) return;
  RECT rc;
  GetClientRect(g_qa, &rc);
  g_qaCtl->put_Bounds(rc);
}
/** Frosted where Windows 11 can (acrylic: DWMSBT_TRANSIENTWINDOW), rounded corners, theme colours. */
static void styleQuickAsk() {
  if (!g_qa) return;
  BOOL dark = g_day ? FALSE : TRUE;
  if (FAILED(DwmSetWindowAttribute(g_qa, DWMWA_USE_IMMERSIVE_DARK_MODE, &dark, sizeof(dark)))) DwmSetWindowAttribute(g_qa, 19, &dark, sizeof(dark));
  DWM_WINDOW_CORNER_PREFERENCE corner = DWMWCP_ROUND;
  DwmSetWindowAttribute(g_qa, DWMWA_WINDOW_CORNER_PREFERENCE, &corner, sizeof(corner));
  g_qaAcrylic = false;
  if (windowsBuild() >= 22621) {
    MARGINS m{-1, -1, -1, -1};
    DwmExtendFrameIntoClientArea(g_qa, &m);
    DWM_SYSTEMBACKDROP_TYPE type = DWMSBT_TRANSIENTWINDOW;
    g_qaAcrylic = SUCCEEDED(DwmSetWindowAttribute(g_qa, DWMWA_SYSTEMBACKDROP_TYPE, &type, sizeof(type)));
  }
  ComPtr<ICoreWebView2Controller2> c2;
  COLORREF c = baseColor();
  if (g_qaCtl && SUCCEEDED(g_qaCtl.As(&c2))) c2->put_DefaultBackgroundColor({(BYTE)(g_qaAcrylic ? 0 : 255), GetRValue(c), GetGValue(c), GetBValue(c)});
  InvalidateRect(g_qa, nullptr, TRUE);
}
static void saveQuickPlace() {
  if (!g_qa || !IsWindowVisible(g_qa)) return;
  RECT r;
  GetWindowRect(g_qa, &r);
  setPref(L"quickAskPlace", std::to_wstring(r.left) + L"," + std::to_wstring(r.top));
}
/** Where it was last time (if that's still on a screen), else centred near the top of the screen
 *  the mouse is on. */
static void placeQuickAsk() {
  POINT cur;
  GetCursorPos(&cur);
  HMONITOR mon = MonitorFromPoint(cur, MONITOR_DEFAULTTONEAREST);
  UINT dpiX = 96, dpiY = 96;
  using GetDpiForMonitorFn = HRESULT(WINAPI*)(HMONITOR, int, UINT*, UINT*);
  if (HMODULE shcore = LoadLibraryW(L"shcore.dll")) {
    if (auto fn = reinterpret_cast<GetDpiForMonitorFn>(reinterpret_cast<void*>(GetProcAddress(shcore, "GetDpiForMonitor")))) fn(mon, 0, &dpiX, &dpiY);
    FreeLibrary(shcore);
  }
  int w = MulDiv(kQuickWidthDip, (int)dpiX, 96), h = MulDiv(g_qaHeightDip, (int)dpiX, 96);
  int x = 0, y = 0;
  std::wstring place = getPref(L"quickAskPlace");
  if (swscanf_s(place.c_str(), L"%d,%d", &x, &y) == 2 && MonitorFromPoint(POINT{x + 40, y + 20}, MONITOR_DEFAULTTONULL)) {
    SetWindowPos(g_qa, HWND_TOPMOST, x, y, 0, 0, SWP_NOSIZE | SWP_NOACTIVATE);
    // The size follows the DPI of the screen it is on (WM_DPICHANGED may not come for a hidden window).
    UINT dpi = GetDpiForWindow(g_qa);
    SetWindowPos(g_qa, HWND_TOPMOST, 0, 0, MulDiv(kQuickWidthDip, (int)dpi, 96), MulDiv(g_qaHeightDip, (int)dpi, 96), SWP_NOMOVE | SWP_NOACTIVATE);
    return;
  }
  MONITORINFO mi{sizeof(mi)};
  GetMonitorInfoW(mon, &mi);
  RECT wa = mi.rcWork;
  x = wa.left + (wa.right - wa.left - w) / 2;
  y = wa.top + (wa.bottom - wa.top) / 6;
  SetWindowPos(g_qa, HWND_TOPMOST, x, y, w, h, SWP_NOACTIVATE);
}
static bool quickAskVisible() { return g_qa && IsWindowVisible(g_qa); }
static void voicePillSync();
/** soft: it lost the focus (a click elsewhere): her voice turn and spoken reply go on, the pill shows them. */
static void hideQuickAsk(bool soft = false) {
  if (!quickAskVisible()) return;
  saveQuickPlace();
  ShowWindow(g_qa, SW_HIDE);
  if (g_qaWeb) g_qaWeb->ExecuteScript(soft ? L"window.saraQuick&&saraQuick.hidden({soft:true})" : L"window.saraQuick&&saraQuick.hidden()", nullptr);
  voicePillSync();
}
static std::wstring g_qaContext = L"{}";  // what the shortcut found in the app in front (quickAskHotkey)
static void screenOfferAct(const std::wstring& act);
static void ensureQuickAsk();
/** The shortcut (or the tray's "Ask Sara…"): show it over whatever is in front, typing ready. */
static void showQuickAsk() {
  if (g_server.empty()) return showWindow();  // nothing to ask yet: the window sets her up
  ensureQuickAsk();
  if (!g_qaReady || !g_qaWeb) {
    g_qaWantShow = true;
    return;
  }
  g_qaWantShow = false;
  placeQuickAsk();
  styleQuickAsk();
  g_qaShownAt = GetTickCount();
  ShowWindow(g_qa, SW_SHOW);
  SetWindowPos(g_qa, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
  SetForegroundWindow(g_qa);
  g_qaCtl->put_IsVisible(TRUE);
  g_qaCtl->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
  std::wstring js = std::wstring(L"window.saraQuick&&saraQuick.show({theme:'") + (g_day ? L"day" : L"night") + L"',solid:" + (g_qaAcrylic ? L"false" : L"true") +
                    L",shortcut:'" + jsonEscape(shortcutLabel()) + L"',context:" + g_qaContext + L",speak:" + (prefOn(L"speakReplies", false) ? L"true" : L"false") + L"})";
  g_qaContext = L"{}";
  g_qaWeb->ExecuteScript(js.c_str(), nullptr);
  voicePillSync();
}
static void toggleQuickAsk() {
  if (quickAskVisible() && GetForegroundWindow() == g_qa) hideQuickAsk();
  else showQuickAsk();
}
/** Asks the page to fetch "Now", her mood and face again (the timer, the tray menu, a decision). */
static void refreshNow() {
  if (g_qaReady && g_qaWeb) g_qaWeb->ExecuteScript(L"window.saraQuick&&saraQuick.refresh()", nullptr);
}
/** Allow / Deny from the tray menu: the same route the approval card in the chat uses. */
static void decideFromTray(const std::wstring& approvalId, bool ok) {
  if (!g_qaReady || !g_qaWeb || approvalId.empty()) return;
  g_qaWeb->ExecuteScript((L"window.saraQuick&&saraQuick.decide(\"" + jsonEscape(approvalId) + L"\"," + (ok ? L"true" : L"false") + L")").c_str(), nullptr);
}
/** W0.5: the tray's "Always allow is on — Turn off": the quick-ask page turns it off (the same route as Settings). */
static void alwaysOffFromTray() {
  g_now.always = false;  // the menu drops the item at once; the page's refresh confirms it
  if (!g_qaReady || !g_qaWeb) return;
  g_qaWeb->ExecuteScript(L"window.saraQuick&&saraQuick.alwaysOff&&saraQuick.alwaysOff()", nullptr);
  logLine(L"always allow: turned off from the tray");
}
static void openConversation(const std::wstring& conv);

static void onQuickWake(std::map<std::wstring, std::wstring>& m);  // Phase 126 (below)
static void takeFiles(const std::vector<std::wstring>& paths);
static std::vector<std::wstring> g_qaDropped;
static void quickWindowShot();  // quick ask anywhere (below)
static void onQuickMessage(const std::wstring& json, const std::wstring& source) {
  // Only the quick-ask page this app served for the server in use.
  if (g_qaServer.empty() || g_qaServer != g_server || source.rfind(g_qaServer + kQuickPath, 0) != 0) return;
  auto m = parseFlatJson(json);
  if (m[L"m"] != L"qa") return;
  const std::wstring& a = m[L"a"];
  g_loopWatch.stage(L"quick ask: " + a);
  if (a == L"offer") return screenOfferAct(m[L"act"]);  // V4.5: the screen companion's bubble
  if (a == L"ready") {
    g_qaReady = true;
    if (g_qaWantShow) showQuickAsk();
    runToastQueue();  // a toast's Allow / Snooze that came before the page was there
  } else if (a == L"hide") {
    hideQuickAsk();
  } else if (a == L"size") {
    int h = std::max(96, std::min(560, _wtoi(m[L"h"].c_str())));
    if (h == g_qaHeightDip) return;
    g_qaHeightDip = h;
    if (!g_qa) return;
    UINT dpi = GetDpiForWindow(g_qa);
    RECT r;
    GetWindowRect(g_qa, &r);
    SetWindowPos(g_qa, nullptr, 0, 0, r.right - r.left, MulDiv(h, (int)dpi, 96), SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE);
  } else if (a == L"open") {
    // "Open in Sara": the conversation continues in the main window.
    hideQuickAsk();
    showWindow();
    openConversation(m[L"conv"]);
  } else if (a == L"state") {
    takeNow(m);
  } else if (a == L"reminder") {
    notifyReminder(m);  // Phase 75 stage 3: a reminder went off (the page's /api/events)
  } else if (a == L"wake") {
    onQuickWake(m);  // Phase 126: Hey Sara and the talk shortcut
  } else if (a == L"files") {
    // Files dropped on the quick ask: into the main window's message box, like Send To.
    auto files = g_qaDropped;
    g_qaDropped.clear();
    hideQuickAsk();
    takeFiles(files);
  } else if (a == L"window") {
    quickWindowShot();  // "This window": one picture of the app that was in front
  }
}

// 3.5.1: typing always reaches the page. When a window is activated without a click in its page (at
// start, from the taskbar or Alt+Tab, when one of her cards, her badge or another app's window goes
// away) Windows gives the keyboard to the window itself, and nothing passed it on to the web view: the
// keys went to the frame, which drops them, while the page still showed its caret. So whenever the
// frame of the window in front has the keyboard, its web view takes it (MoveFocus, as WebView2 asks
// hosts to do): on WM_SETFOCUS, after activation, after each hands op (cards, pictures), when the badge
// goes, and when a key still lands on the frame.
static void focusPage(HWND w) {
  if (w && w == g_wnd && g_controller && IsWindowVisible(w) && !IsIconic(w)) g_controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
  else if (w && w == g_qa && g_qaCtl && IsWindowVisible(w)) g_qaCtl->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
}
static void focusPageIfFrame() {
  // The window in front, or else this thread's active window: shown behind another app (at start) or
  // under one of her cards, it is the one that gets the keys when it comes back, and coming back to
  // the front sends it nothing when its focus doesn't change.
  HWND fg = GetForegroundWindow(), a = GetActiveWindow();
  HWND w = fg && (fg == g_wnd || fg == g_qa) ? fg : a && (a == g_wnd || a == g_qa) ? a : nullptr;
  if (!w) return;  // another app's window is this thread's, or nothing of hers is active: leave it be
  HWND f = GetFocus();  // this thread's keyboard focus (shared with the web view's windows)
  if (!f || f == w) focusPage(w);
}

static LRESULT CALLBACK QuickProc(HWND h, UINT msg, WPARAM wp, LPARAM lp) {
  switch (msg) {
    case WM_NCCALCSIZE:
      if (wp) return 0;  // no frame: the page draws everything (DWM keeps the shadow and corners)
      break;
    case WM_ACTIVATE:
      // Clicking anywhere else hides it (not in the first moment after showing).
      if (LOWORD(wp) == WA_INACTIVE && GetTickCount() - g_qaShownAt > 400) hideQuickAsk(true);
      else if (LOWORD(wp) != WA_INACTIVE && g_wnd) PostMessageW(g_wnd, WM_APP_FOCUSPAGE, 0, 0);  // 3.5.1: after Windows has set the focus
      break;
    case WM_SETFOCUS:
      if (g_qaCtl) {
        g_qaCtl->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);  // 3.5.1: the frame never keeps the keyboard
        return 0;
      }
      break;
    case WM_KEYDOWN:
    case WM_CHAR:
      focusPage(h);  // 3.5.1: a key landed on the frame (lost): the next ones go to the page
      return 0;
    case WM_EXITSIZEMOVE:
      saveQuickPlace();
      break;
    case WM_SIZE:
      layoutQuickAsk();
      return 0;
    case WM_DPICHANGED: {
      const RECT* r = reinterpret_cast<const RECT*>(lp);
      SetWindowPos(h, nullptr, r->left, r->top, r->right - r->left, r->bottom - r->top, SWP_NOZORDER | SWP_NOACTIVATE);
      return 0;
    }
    case WM_ERASEBKGND:
      return 1;
    case WM_PAINT: {
      PAINTSTRUCT ps;
      HDC dc = BeginPaint(h, &ps);
      HBRUSH b = g_qaAcrylic ? (HBRUSH)GetStockObject(BLACK_BRUSH) : CreateSolidBrush(baseColor());
      FillRect(dc, &ps.rcPaint, b);
      if (!g_qaAcrylic) DeleteObject(b);
      EndPaint(h, &ps);
      return 0;
    }
    case WM_CLOSE:
      hideQuickAsk();
      return 0;
  }
  return DefWindowProcW(h, msg, wp, lp);
}

static void closeQuickAskWebView() {
  g_qaReady = false;
  g_qaServer.clear();
  if (g_qaCtl) g_qaCtl->Close();
  g_qaCtl.Reset();
  g_qaWeb.Reset();
}

/** Answers <server>/__sara_desktop/quick-ask with the page from the program's resources; nothing
 *  for that address ever reaches the server. (The quick-ask view bypasses the server's service
 *  worker, which would otherwise forward the navigation with its own fetch: see ensureQuickAsk.) */
static void serveQuickAskFrom(ICoreWebView2* web) {
  if (!web || g_server.empty()) return;
  std::wstring filter = g_server + kQuickPath + L"*";
  ComPtr<ICoreWebView2> w(web);
  ComPtr<ICoreWebView2_22> w22;
  if (SUCCEEDED(w.As(&w22))) w22->AddWebResourceRequestedFilterWithRequestSourceKinds(filter.c_str(), COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL, COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL);
  else web->AddWebResourceRequestedFilter(filter.c_str(), COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL);
  web->add_WebResourceRequested(Callback<ICoreWebView2WebResourceRequestedEventHandler>([](ICoreWebView2*, ICoreWebView2WebResourceRequestedEventArgs* a) -> HRESULT {
    ComPtr<ICoreWebView2WebResourceRequest> req;
    a->get_Request(&req);
    LPWSTR uri = nullptr;
    req->get_Uri(&uri);
    std::wstring u = uri ? uri : L"";
    CoTaskMemFree(uri);
    if (g_server.empty() || u.rfind(g_server + kQuickPath, 0) != 0) return S_OK;
    std::string html = quickAskHtml();
    ComPtr<IStream> body;
    body.Attach(SHCreateMemStream(reinterpret_cast<const BYTE*>(html.data()), (UINT)html.size()));
    ComPtr<ICoreWebView2WebResourceResponse> resp;
    // Its own rules: scripts and styles only from itself, requests only to this server.
    if (g_env && SUCCEEDED(g_env->CreateWebResourceResponse(body.Get(), 200, L"OK",
                                                             L"Content-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\n"
                                                             L"Content-Security-Policy: default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data: blob:; media-src blob:; connect-src 'self'; base-uri 'none'; form-action 'none'",
                                                             &resp)))
      a->put_Response(resp.Get());
    return S_OK;
  }).Get(), nullptr);
}

/** The quick-ask window (once) and its web view for the server in use (again after a switch). */
static void ensureQuickAsk() {
  if (!g_qa) {
    WNDCLASSEXW wc{sizeof(wc)};
    wc.lpfnWndProc = QuickProc;
    wc.hInstance = g_inst;
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    wc.lpszClassName = kQuickClass;
    RegisterClassExW(&wc);
    // A tool window (no taskbar button), above other apps; WS_THICKFRAME for DWM's shadow and acrylic.
    g_qa = CreateWindowExW(WS_EX_TOOLWINDOW | WS_EX_TOPMOST, kQuickClass, L"Ask Sara", WS_POPUP | WS_THICKFRAME, 0, 0, MulDiv(kQuickWidthDip, (int)windowDpi(), 96),
                           MulDiv(g_qaHeightDip, (int)windowDpi(), 96), nullptr, nullptr, g_inst, nullptr);
    styleQuickAsk();
  }
  if (g_server.empty() || !g_env) return;
  if (g_qaCtl && g_qaServer == g_server) return;
  if (g_qaCreating) return;
  closeQuickAskWebView();
  g_qaCreating = true;
  std::wstring server = g_server;
  auto done = Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>([server](HRESULT r, ICoreWebView2Controller* ctl) -> HRESULT {
    g_qaCreating = false;
    if (FAILED(r) || !ctl) {
      logLine(L"quick ask: no web view (" + std::to_wstring(r) + L")");
      return S_OK;
    }
    if (server != g_server) {  // switched meanwhile: make it for the new one
      ctl->Close();
      ensureQuickAsk();
      return S_OK;
    }
    g_qaCtl = ctl;
    g_qaCtl->get_CoreWebView2(&g_qaWeb);
    g_qaServer = server;
    styleQuickAsk();
    layoutQuickAsk();
    ComPtr<ICoreWebView2Settings> settings;
    g_qaWeb->get_Settings(&settings);
    settings->put_AreDevToolsEnabled(FALSE);
    settings->put_IsStatusBarEnabled(FALSE);
    settings->put_AreDefaultContextMenusEnabled(TRUE);
    settings->put_IsZoomControlEnabled(FALSE);
    ComPtr<ICoreWebView2Settings9> s9;
    if (SUCCEEDED(settings.As(&s9))) s9->put_IsNonClientRegionSupportEnabled(TRUE);  // the header moves the window
    ComPtr<ICoreWebView2Settings2> s2;
    if (SUCCEEDED(settings.As(&s2))) {
      LPWSTR ua = nullptr;
      s2->get_UserAgent(&ua);
      std::wstring full = std::wstring(ua ? ua : L"") + L" SaraDesktop/1 (Windows)";
      CoTaskMemFree(ua);
      s2->put_UserAgent(full.c_str());
    }
    // The page itself: answered here, never fetched from the server.
    std::wstring page = g_qaServer + kQuickPath;
    serveQuickAskFrom(g_qaWeb.Get());
    // Nothing else opens in it: links go to the browser.
    g_qaWeb->add_NavigationStarting(Callback<ICoreWebView2NavigationStartingEventHandler>([](ICoreWebView2*, ICoreWebView2NavigationStartingEventArgs* a) -> HRESULT {
      LPWSTR uri = nullptr;
      a->get_Uri(&uri);
      std::wstring u = uri ? uri : L"";
      CoTaskMemFree(uri);
      if ((!g_qaServer.empty() && u.rfind(g_qaServer + kQuickPath, 0) == 0) || u == L"about:blank") return S_OK;
      a->put_Cancel(TRUE);
      if (u.rfind(L"http", 0) == 0) ShellExecuteW(nullptr, L"open", u.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
      return S_OK;
    }).Get(), nullptr);
    g_qaWeb->add_NewWindowRequested(Callback<ICoreWebView2NewWindowRequestedEventHandler>([](ICoreWebView2*, ICoreWebView2NewWindowRequestedEventArgs* a) -> HRESULT {
      a->put_Handled(TRUE);
      return S_OK;
    }).Get(), nullptr);
    // Only ever the quick-ask page: anything else that loads here (it never should) is closed at once.
    g_qaWeb->add_NavigationCompleted(Callback<ICoreWebView2NavigationCompletedEventHandler>([](ICoreWebView2* w, ICoreWebView2NavigationCompletedEventArgs*) -> HRESULT {
      LPWSTR src = nullptr;
      w->get_Source(&src);
      bool blank = src && wcscmp(src, L"about:blank") == 0;
      CoTaskMemFree(src);
      if (blank) return S_OK;
      w->ExecuteScript(L"typeof window.saraQuick === 'object' && document.title === 'Ask Sara'", Callback<ICoreWebView2ExecuteScriptCompletedHandler>([](HRESULT, LPCWSTR result) -> HRESULT {
        if (result && wcscmp(result, L"true") != 0 && g_qaWeb) {
          logLine(L"quick ask: the page that loaded wasn't the quick-ask page; closed it");
          g_qaReady = false;
          g_qaWeb->Navigate(L"about:blank");
        }
        return S_OK;
      }).Get());
      return S_OK;
    }).Get(), nullptr);
    // Phase 75 stage 3: the microphone for talking instead of typing (its own page only); nothing else.
    g_qaWeb->add_PermissionRequested(Callback<ICoreWebView2PermissionRequestedEventHandler>([](ICoreWebView2*, ICoreWebView2PermissionRequestedEventArgs* a) -> HRESULT {
      LPWSTR uri = nullptr;
      a->get_Uri(&uri);
      std::wstring u = uri ? uri : L"";
      CoTaskMemFree(uri);
      COREWEBVIEW2_PERMISSION_KIND k;
      a->get_PermissionKind(&k);
      bool mic = k == COREWEBVIEW2_PERMISSION_KIND_MICROPHONE && !g_qaServer.empty() && u.rfind(g_qaServer + kQuickPath, 0) == 0;
      a->put_State(mic ? COREWEBVIEW2_PERMISSION_STATE_ALLOW : COREWEBVIEW2_PERMISSION_STATE_DENY);
      return S_OK;
    }).Get(), nullptr);
    g_qaWeb->add_WebMessageReceived(Callback<ICoreWebView2WebMessageReceivedEventHandler>([](ICoreWebView2*, ICoreWebView2WebMessageReceivedEventArgs* a) -> HRESULT {
      LPWSTR json = nullptr, src = nullptr;
      a->get_WebMessageAsJson(&json);
      a->get_Source(&src);
      std::wstring j = json ? json : L"", s = src ? src : L"";
      CoTaskMemFree(json);
      CoTaskMemFree(src);
      g_qaDropped = sarasave::messageFiles(a);  // files dropped on the quick ask (the page's 'files')
      onQuickMessage(j, s);
      return S_OK;
    }).Get(), nullptr);
    // Escape hides it even when the page has no focus.
    g_qaCtl->add_AcceleratorKeyPressed(Callback<ICoreWebView2AcceleratorKeyPressedEventHandler>([](ICoreWebView2Controller*, ICoreWebView2AcceleratorKeyPressedEventArgs* a) -> HRESULT {
      COREWEBVIEW2_KEY_EVENT_KIND kind;
      UINT key = 0;
      a->get_KeyEventKind(&kind);
      a->get_VirtualKey(&key);
      if (key == VK_ESCAPE && kind == COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN) {
        a->put_Handled(TRUE);
        PostMessageW(g_qa, WM_CLOSE, 0, 0);
      }
      return S_OK;
    }).Get(), nullptr);
    // web/sw.js answers every navigation on her address with its own fetch, which WebView2 doesn't
    // hand to WebResourceRequested: this view (only this one) bypasses service workers, then opens
    // the page. The main window keeps the worker (its offline page).
    std::wstring target = page;
    auto go = [target](HRESULT r2, LPCWSTR) -> HRESULT {
      if (FAILED(r2)) logLine(L"quick ask: couldn't bypass the service worker (" + std::to_wstring(r2) + L")");
      if (g_qaWeb) g_qaWeb->Navigate(target.c_str());
      return S_OK;
    };
    // (setBypassServiceWorker only takes effect with the Network domain on.)
    HRESULT hr = g_qaWeb->CallDevToolsProtocolMethod(L"Network.enable", L"{}", Callback<ICoreWebView2CallDevToolsProtocolMethodCompletedHandler>([go](HRESULT, LPCWSTR) -> HRESULT {
                                                       if (!g_qaWeb || FAILED(g_qaWeb->CallDevToolsProtocolMethod(L"Network.setBypassServiceWorker", L"{\"bypass\":true}",
                                                                                                                 Callback<ICoreWebView2CallDevToolsProtocolMethodCompletedHandler>(go).Get())))
                                                         go(E_FAIL, nullptr);
                                                       return S_OK;
                                                     }).Get());
    if (FAILED(hr)) g_qaWeb->Navigate(page.c_str());
    return S_OK;
  });
  // The same profile as the main window for this server, so it has the same sign-in.
  ComPtr<ICoreWebView2Environment10> env10;
  if (!g_profile.empty() && g_profile != L"s1" && SUCCEEDED(g_env.As(&env10))) {
    ComPtr<ICoreWebView2ControllerOptions> opts;
    if (SUCCEEDED(env10->CreateCoreWebView2ControllerOptions(&opts))) {
      opts->put_ProfileName((L"sara-" + g_profile).c_str());
      env10->CreateCoreWebView2ControllerWithOptions(g_qa, opts.Get(), done.Get());
      return;
    }
  }
  g_env->CreateCoreWebView2Controller(g_qa, done.Get());
}

// ---------- Phase 75 stage 3: native notifications (toasts with buttons) ----------
// What shows a toast, and the rule against two notifications for one event:
//   - approvals waiting (the quick-ask page's "Now", asked every 45 s, every few seconds while a turn
//     runs, and on /api/events): one toast each, with what she wants to run (summary + command) and
//     Allow / Deny / Open in Sara. Only while the window isn't in front (the card is there) and the
//     quick-ask window isn't either. Decided anywhere else: the toast goes away. The web app never
//     notifies for approvals, so there is nothing to replace.
//   - reminders going off (the quick-ask page's /api/events 'message' with reason 'reminder'): a
//     toast with Done / Snooze 10 min. The page in the main window also says the same reminder
//     through SaraDesktop.notify(); both carry the same tag (her conversation + the text), so the
//     one with the buttons replaces the page's, and the page's is dropped when ours came first.
//   - everything the page says through SaraDesktop.notify() (messages, calls, sign-in requests) and
//     any web Notification it shows (WebView2 NotificationReceived): a plain toast that opens that
//     conversation. The old tray balloon is the fallback when toasts don't work here.
// Off with the page's Settings → This computer → Notifications switch, signed out, and on the demo.
// A button press is only ever acted on for an approval this app showed, for the server in use, that
// is still waiting: Allow then calls the same route as the tray's Allow and the chat's card. Anything
// else (a click after a restart, another server's) opens the conversation so the owner decides there.
static bool g_toastOk = false;                                   // toasts work on this PC
static std::wstring g_toastProfile;                              // the server the approval toasts are for
static std::map<std::wstring, std::wstring> g_toastApprovals;    // approval id → its toast's tag
struct ToastReminder {
  std::wstring rid, conv, text;
  DWORD at = 0;
};
static std::map<std::wstring, ToastReminder> g_toastReminders;   // tag → a reminder we showed
static std::map<std::wstring, DWORD> g_pageToasts;               // tag → when the page's own notify showed it
static std::vector<std::wstring> g_toastQueue;                   // clicks waiting for the window / the page
static const DWORD kSameEventMs = 5 * 60 * 1000;

/** Ids from the server go into toast arguments as they are only if they're plain. */
static std::wstring plainId(const std::wstring& s, size_t max = 80) {
  std::wstring o;
  for (wchar_t c : s.substr(0, max))
    if (iswalnum(c) || c == L'-' || c == L'_') o += c;
  return o;
}
static std::wstring clip(const std::wstring& s, size_t n) { return s.size() <= n ? s : s.substr(0, n - 1) + L"…"; }
/** A short stable tag (toasts allow 64 characters): FNV-1a 64 of the key. */
static std::wstring toastTag(const wchar_t* prefix, const std::wstring& key) {
  unsigned long long h = 1469598103934665603ULL;
  for (wchar_t c : key) {
    h ^= (unsigned long long)c;
    h *= 1099511628211ULL;
  }
  wchar_t b[24];
  swprintf(b, 24, L"%016llx", h);
  return prefix + std::wstring(b);
}
/** The same event from the page and from us: her conversation and the text. */
static std::wstring messageTag(const std::wstring& conv, const std::wstring& body) { return toastTag(L"m", conv + L"\n" + body.substr(0, 500)); }
static void forgetOld(std::map<std::wstring, DWORD>& m) {
  for (auto it = m.begin(); it != m.end();) it = GetTickCount() - it->second > kSameEventMs ? m.erase(it) : std::next(it);
}

/** Her icon as a PNG for the toast (written once, next to the settings). */
static std::wstring toastIconPath() {
  // 3.5.2: her face, when the server has one for her (the same 256 px picture).
  if (!g_iconPng.empty()) {
    std::wstring face = dataDir() + L"\\toast-icon-" + serverTag() + L"-" + fnvHex(g_iconPng) + L".png";
    if (fileExists(face) || writeAll(face, g_iconPng)) {
      dropOldIconFiles(L"toast-icon-" + serverTag() + L"-", L".png", face);
      return face;
    }
  }
  std::wstring path = dataDir() + L"\\toast-icon.png";
  if (fileExists(path)) return path;
  HICON icon = (HICON)LoadImageW(g_inst, MAKEINTRESOURCEW(IDI_SARA), IMAGE_ICON, 256, 256, 0);
  ComPtr<IWICImagingFactory> f;
  ComPtr<IWICBitmap> bmp;
  ComPtr<IWICStream> st;
  ComPtr<IWICBitmapEncoder> enc;
  ComPtr<IWICBitmapFrameEncode> frame;
  bool ok = icon && SUCCEEDED(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&f))) && SUCCEEDED(f->CreateBitmapFromHICON(icon, &bmp)) &&
            SUCCEEDED(f->CreateStream(&st)) && SUCCEEDED(st->InitializeFromFilename(path.c_str(), GENERIC_WRITE)) && SUCCEEDED(f->CreateEncoder(GUID_ContainerFormatPng, nullptr, &enc)) &&
            SUCCEEDED(enc->Initialize(st.Get(), WICBitmapEncoderNoCache)) && SUCCEEDED(enc->CreateNewFrame(&frame, nullptr)) && SUCCEEDED(frame->Initialize(nullptr)) &&
            SUCCEEDED(frame->WriteSource(bmp.Get(), nullptr)) && SUCCEEDED(frame->Commit()) && SUCCEEDED(enc->Commit());
  if (icon) DestroyIcon(icon);
  if (!ok) {
    st.Reset();
    DeleteFileW(path.c_str());
    return L"";
  }
  return path;
}

/** Once at start: who she is to Windows, her toast registration and the activator for clicks. */
static void initToasts() {
  saratoast::registerApp(aumid(), toastClsidText(), testRun() ? BRAND_W L" (test)" : BRAND_W, toastIconPath(), exePath());
  saratoast::state().onActivate = [](const std::wstring& who, const std::wstring& args) {
    if (!who.empty() && _wcsicmp(who.c_str(), aumid()) != 0) return;
    if (g_toastQueue.size() < 20) g_toastQueue.push_back(args.substr(0, 2048));
    if (g_wnd) PostMessageW(g_wnd, WM_APP_TOAST, 0, 0);
  };
  if (!saratoast::registerActivator(toastClsid())) logLine(L"toasts: couldn't take clicks on them");
  g_toastOk = saratoast::init(aumid());
  if (!g_toastOk) logLine(L"toasts: not available here; using the tray balloon");
  stampShortcuts();
}

/** Notifications are on, and the owner isn't already looking at Sara. */
static bool notifyNow() { return prefOn(L"notifications", true) && !windowInFront() && !(quickAskVisible() && GetForegroundWindow() == g_qa); }

/** A plain toast (title, text) that opens that conversation; the tray balloon if toasts don't work. */
static bool toastMessage(const std::wstring& title, const std::wstring& body, const std::wstring& conv, const std::wstring& tag, const std::wstring& group) {
  if (g_toastOk) {
    std::wstring launch = L"a=open&p=" + plainId(g_profile) + L"&c=" + plainId(conv, 64);
    std::wstring x = L"<toast launch=\"" + saratoast::xml(launch) + L"\"><visual><binding template=\"ToastGeneric\"><text>" + saratoast::xml(clip(title, 120)) + L"</text><text>" +
                     saratoast::xml(clip(body, 400)) + L"</text></binding></visual></toast>";
    if (saratoast::show(x, tag, group)) return true;
  }
  g_pendingConv = conv;
  trayBalloon(title, body);
  return false;
}
/** The app's own messages ("Sara is still here", a shortcut clash). */
static void notifyPlain(const std::wstring& title, const std::wstring& body) { toastMessage(title, body, L"", toastTag(L"p", title), L"app"); }

/** SaraDesktop.notify() and web notifications from the page: one toast each (see above). */
static void notifyFromPage(const std::wstring& title, const std::wstring& body, const std::wstring& conv) {
  if (!prefOn(L"notifications", true) || windowInFront()) return;
  std::wstring tag = messageTag(plainId(conv, 64), body);
  auto r = g_toastReminders.find(tag);
  if (r != g_toastReminders.end() && GetTickCount() - r->second.at < kSameEventMs) return;  // ours (with Done / Snooze) is there
  forgetOld(g_pageToasts);
  g_pageToasts[tag] = GetTickCount();
  toastMessage(title, body, conv, tag, L"msg");
}

/** Approvals waiting ("id\tconv\tsummary\tcommand" lines from the page): a toast for each new one,
 *  and the toasts of the ones no longer waiting removed. */
static void notifyApprovals(const std::wstring& lines) {
  if (g_toastProfile != g_profile) {
    for (auto& t : g_toastApprovals) saratoast::remove(t.second, L"approval");
    g_toastApprovals.clear();
    g_toastProfile = g_profile;
  }
  std::set<std::wstring> waiting;
  size_t start = 0;
  while (start < lines.size() && waiting.size() < kNowMax) {
    size_t end = lines.find(L'\n', start);
    std::wstring line = lines.substr(start, end == std::wstring::npos ? std::wstring::npos : end - start);
    start = end == std::wstring::npos ? lines.size() : end + 1;
    std::vector<std::wstring> f;
    size_t a = 0;
    for (size_t b; (b = line.find(L'\t', a)) != std::wstring::npos; a = b + 1) f.push_back(line.substr(a, b - a));
    f.push_back(line.substr(a));
    if (f.size() != 4) continue;
    std::wstring id = plainId(f[0]), conv = plainId(f[1], 64);
    if (id.empty() || id != f[0]) continue;
    waiting.insert(id);
    if (g_toastApprovals.count(id) || !notifyNow()) continue;
    std::wstring tag = toastTag(L"a", id);
    std::wstring who = g_now.name.empty() ? L"Sara" : g_now.name;
    std::wstring base = L"&id=" + id + L"&p=" + plainId(g_profile) + L"&c=" + conv;
    // What she wants to do and the command itself, so an Allow from here is an informed OK.
    std::wstring x = L"<toast launch=\"" + saratoast::xml(L"a=open" + base) + L"\"><visual><binding template=\"ToastGeneric\"><text>" + saratoast::xml(clip(who, 60) + L" wants your OK") +
                     L"</text><text>" + saratoast::xml(clip(f[2], 160)) + L"</text>" + (f[3].empty() ? L"" : L"<text>" + saratoast::xml(clip(f[3], 300)) + L"</text>") +
                     L"<text placement=\"attribution\">Allow only if you expected this</text></binding></visual><actions>"
                     L"<action content=\"Allow\" arguments=\"" + saratoast::xml(L"a=allow" + base) + L"\" activationType=\"background\"/>"
                     L"<action content=\"Deny\" arguments=\"" + saratoast::xml(L"a=deny" + base) + L"\" activationType=\"background\"/>"
                     L"<action content=\"Open in " BRAND_W L"\" arguments=\"" + saratoast::xml(L"a=open" + base) + L"\" activationType=\"foreground\"/></actions></toast>";
    if (g_toastOk && saratoast::show(x, tag, L"approval")) g_toastApprovals[id] = tag;
    else if (!g_toastOk) {
      // No toasts here: one balloon (no buttons); the tray menu's "Now" has Allow / Deny.
      g_toastApprovals[id] = L"";
      g_pendingConv = conv;
      trayBalloon(clip(who, 60) + L" wants your OK", clip(f[2], 120) + L". Right-click her icon → Now to allow or deny.");
    }
  }
  for (auto it = g_toastApprovals.begin(); it != g_toastApprovals.end();) {
    if (waiting.count(it->first)) {
      ++it;
      continue;
    }
    saratoast::remove(it->second, L"approval");
    it = g_toastApprovals.erase(it);
  }
}

/** {a:'reminder', conv, rid, text} from the quick-ask page: a toast with Done / Snooze 10 min. */
static void notifyReminder(std::map<std::wstring, std::wstring>& m) {
  if (!g_now.signedIn || g_now.demo || !notifyNow()) return;
  std::wstring conv = plainId(m[L"conv"], 64), rid = plainId(m[L"rid"], 20), text = m[L"text"].substr(0, 2000);
  if (text.empty()) return;
  std::wstring tag = messageTag(conv, text);
  for (auto it = g_toastReminders.begin(); it != g_toastReminders.end();) it = GetTickCount() - it->second.at > 60 * 60 * 1000 ? g_toastReminders.erase(it) : std::next(it);
  g_toastReminders[tag] = ToastReminder{rid, conv, text, GetTickCount()};
  std::wstring base = L"&t=" + tag + L"&r=" + rid + L"&p=" + plainId(g_profile) + L"&c=" + conv;
  std::wstring x = L"<toast scenario=\"reminder\" launch=\"" + saratoast::xml(L"a=open" + base) + L"\"><visual><binding template=\"ToastGeneric\"><text>Reminder</text><text>" +
                   saratoast::xml(clip(text, 400)) + L"</text></binding></visual><actions>"
                   L"<action content=\"Done\" arguments=\"" + saratoast::xml(L"a=done" + base) + L"\" activationType=\"background\"/>"
                   L"<action content=\"Snooze 10 min\" arguments=\"" + saratoast::xml(L"a=snooze" + base) + L"\" activationType=\"background\"/></actions></toast>";
  if (g_toastOk && saratoast::show(x, tag, L"msg")) return;
  forgetOld(g_pageToasts);
  if (!g_pageToasts.count(tag)) toastMessage(L"Reminder", text, conv, tag, L"msg");  // the page didn't say it yet
}

/** "a=allow&id=…&p=…" → its fields. */
static std::map<std::wstring, std::wstring> toastArgs(const std::wstring& s) {
  std::map<std::wstring, std::wstring> out;
  size_t a = 0;
  while (a <= s.size()) {
    size_t b = s.find(L'&', a);
    std::wstring kv = s.substr(a, b == std::wstring::npos ? std::wstring::npos : b - a);
    size_t eq = kv.find(L'=');
    if (eq != std::wstring::npos) out[kv.substr(0, eq)] = kv.substr(eq + 1);
    if (b == std::wstring::npos) break;
    a = b + 1;
  }
  return out;
}

static void openView(const wchar_t* view);
/** One click on a toast. Returns false when it has to wait for the quick-ask page. */
static bool handleToast(const std::wstring& args) {
  auto kv = toastArgs(args);
  const std::wstring& a = kv[L"a"];
  std::wstring p = plainId(kv[L"p"]), conv = plainId(kv[L"c"], 64);
  bool here = !p.empty() && p == g_profile;
  if (a == L"allow" || a == L"deny") {
    std::wstring id = plainId(kv[L"id"]);
    auto it = g_toastApprovals.find(id);
    bool stillWaiting = false;
    for (auto& i : g_now.items) stillWaiting = stillWaiting || (i.kind == L"approval" && i.id == id);
    if (here && it != g_toastApprovals.end() && stillWaiting) {
      if (!g_qaReady) return false;
      // The owner's explicit OK (or no) for exactly what the toast showed: the tray's Allow / Deny.
      logLine(std::wstring(L"toast: ") + (a == L"allow" ? L"allowed " : L"denied ") + id);
      decideFromTray(id, a == L"allow");
      saratoast::remove(it->second, L"approval");
      g_toastApprovals.erase(it);
      return true;
    }
    // Not one we can vouch for (after a restart, another server, already decided): the owner decides on the card.
  } else if (a == L"snooze") {
    if (!here) return true;
    if (!g_qaReady) return false;
    auto it = g_toastReminders.find(kv[L"t"]);
    std::wstring rid = it != g_toastReminders.end() ? it->second.rid : plainId(kv[L"r"], 20);
    std::wstring text = it != g_toastReminders.end() ? it->second.text : L"";
    if (rid.empty() && text.empty()) return true;
    g_qaWeb->ExecuteScript((L"window.saraQuick&&saraQuick.snooze(\"" + jsonEscape(rid) + L"\",\"" + jsonEscape(conv) + L"\",\"" + jsonEscape(text) + L"\")").c_str(), nullptr);
    return true;
  } else if (a == L"done") {
    return true;  // it went off already; the toast is gone
  }
  // The toast itself / Open in Sara: her window with that conversation (switching to its server).
  bool msgs = kv[L"v"] == L"msgs";  // U2.11: a message on a server not in use: its Messages
  if (!p.empty() && !here && !loadProfile(p).url.empty()) {
    postSwitch(p, msgs ? L"/#view=msgs" : conv.empty() ? L"/" : L"/#c=" + conv);
    return true;
  }
  if (msgs) {
    openView(L"msgs");
    return true;
  }
  showWindow();
  if (!conv.empty()) openConversation(conv);
  return true;
}
static void runToastQueue() {
  std::vector<std::wstring> later;
  for (auto& args : std::vector<std::wstring>(g_toastQueue))
    if (!handleToast(args)) later.push_back(args);
  g_toastQueue = later;
}

// ---------- U2.8: the message count on the taskbar button ----------
// A small round count (1–9, 9+) drawn now and laid over the taskbar button (ITaskbarList3), with
// "3 unread messages" for screen readers; gone at 0. The count is every saved server's unread
// messages added up; each page sends 0 when the person turned the Messages popup off.
static UINT g_taskbarCreatedMsg = 0;
static ComPtr<ITaskbarList3> g_taskbar;
static int g_badgeShown = -1;
static void applyBadge() {
  if (!g_wnd) return;
  int n = saracounts::total(g_unread);
  if (!g_taskbar) {
    if (FAILED(CoCreateInstance(CLSID_TaskbarList, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&g_taskbar))) || FAILED(g_taskbar->HrInit())) {
      g_taskbar.Reset();
      return;
    }
  }
  if (n == g_badgeShown) return;
  if (n <= 0) {
    g_taskbar->SetOverlayIcon(g_wnd, nullptr, L"");
  } else {
    HICON icon = saracounts::makeBadgeIcon(n, GetSystemMetricsForDpi(SM_CXSMICON, windowDpi()));
    if (!icon) return;
    std::wstring desc = saracounts::badgeDescription(n);
    g_taskbar->SetOverlayIcon(g_wnd, icon, desc.c_str());
    DestroyIcon(icon);
  }
  g_badgeShown = n;
  logLine(L"badge: " + std::to_wstring(n));
}

// ---------- U2.11: counts from the servers not in use ----------
// Every 2 minutes, one server at a time: a hidden web view in THAT server's own WebView2 profile
// (so its own sign-in, and no other server's cookie) opens <server>/__sara_desktop/counts, a page
// this app answers itself; it asks /api/messages and posts the count back. The web view is closed
// after each ask. A new unread message there: a toast that opens that server's Messages.
static const wchar_t* kCountsPath = L"/__sara_desktop/counts";
static HWND g_pollWnd = nullptr;
static ComPtr<ICoreWebView2Controller> g_pollCtl;
static ComPtr<ICoreWebView2> g_pollWeb;
static std::wstring g_pollId, g_pollUrl;
static std::vector<std::wstring> g_pollQueue;
static void pollNext();
static void pollFinish() {
  KillTimer(g_wnd, kCountsGiveUpTimer);
  if (g_pollCtl) g_pollCtl->Close();
  g_pollCtl.Reset();
  g_pollWeb.Reset();
  g_pollId.clear();
  g_pollUrl.clear();
  pollNext();
}
static void pollOthers() {
  if (!g_env || !g_pollId.empty() || !g_pollQueue.empty()) return;
  for (auto& p : profiles())
    if (p.id != g_profile) g_pollQueue.push_back(p.id);
  pollNext();
}
/** One server's answer: its count (and the toast for a message not told yet). */
static void onCounts(const std::wstring& id, std::map<std::wstring, std::wstring>& m) {
  Profile p = loadProfile(id);
  if (p.url.empty() || id == g_profile) return;
  int n = m[L"error"].empty() ? _wtoi(m[L"unread"].c_str()) : 0;
  if (n < 0) n = 0;
  bool changed = n != unreadOf(id);
  g_unread[id] = n;
  std::wstring key = m[L"key"].substr(0, 200), sec = L"server." + id;
  bool quiet = g_countsQuiet.erase(id) > 0;  // its page was on screen until now
  if (n > 0 && !key.empty() && key != getIni(sec, L"told")) {
    setIni(sec, L"told", key);
    if (!quiet && prefOn(L"notifications", true)) {
      std::wstring title = m[L"title"].empty() ? L"New message" : m[L"title"];
      std::wstring body = m[L"body"].empty() ? L"New message" : m[L"body"];
      std::wstring launch = L"a=open&p=" + plainId(id) + L"&v=msgs";
      std::wstring x = L"<toast launch=\"" + saratoast::xml(launch) + L"\"><visual><binding template=\"ToastGeneric\"><text>" + saratoast::xml(clip(title, 120)) + L"</text><text>" +
                       saratoast::xml(clip(body, 400)) + L"</text><text placement=\"attribution\">" + saratoast::xml(clip(L"On " + p.name, 80)) + L"</text></binding></visual></toast>";
      if (!(g_toastOk && saratoast::show(x, toastTag(L"o", id), L"msg"))) trayBalloon(clip(title, 60) + L" (" + clip(p.name, 40) + L")", clip(body, 200));
      logLine(L"counts: told a new message on " + id);
    }
  }
  if (changed) {
    applyBadge();
    updateTrayTip();
    if (g_web) g_web->ExecuteScript(L"window.saraServersChanged&&saraServersChanged()", nullptr);
  }
}
static void pollNext() {
  while (!g_pollQueue.empty() && g_pollId.empty()) {
    std::wstring id = g_pollQueue.front();
    g_pollQueue.erase(g_pollQueue.begin());
    Profile p = loadProfile(id);
    if (p.url.empty() || id == g_profile || !g_env) continue;
    g_pollId = id;
    g_pollUrl = p.url;
    if (!g_pollWnd) g_pollWnd = CreateWindowExW(WS_EX_TOOLWINDOW, L"STATIC", L"", WS_POPUP, 0, 0, 1, 1, nullptr, nullptr, g_inst, nullptr);
    SetTimer(g_wnd, kCountsGiveUpTimer, 20000, nullptr);
    auto done = Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>([id](HRESULT r, ICoreWebView2Controller* ctl) -> HRESULT {
      if (FAILED(r) || !ctl || id != g_pollId) {
        if (ctl) ctl->Close();
        if (id == g_pollId) PostMessageW(g_wnd, WM_APP_COUNTS, 0, 0);
        return S_OK;
      }
      g_pollCtl = ctl;
      g_pollCtl->put_IsVisible(FALSE);
      g_pollCtl->get_CoreWebView2(&g_pollWeb);
      std::wstring page = g_pollUrl + kCountsPath;
      ComPtr<ICoreWebView2_22> w22;
      if (SUCCEEDED(g_pollWeb.As(&w22))) w22->AddWebResourceRequestedFilterWithRequestSourceKinds((page + L"*").c_str(), COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL, COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL);
      else g_pollWeb->AddWebResourceRequestedFilter((page + L"*").c_str(), COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL);
      g_pollWeb->add_WebResourceRequested(Callback<ICoreWebView2WebResourceRequestedEventHandler>([](ICoreWebView2*, ICoreWebView2WebResourceRequestedEventArgs* a) -> HRESULT {
        ComPtr<ICoreWebView2WebResourceRequest> req;
        a->get_Request(&req);
        LPWSTR uri = nullptr;
        req->get_Uri(&uri);
        std::wstring u = uri ? uri : L"";
        CoTaskMemFree(uri);
        if (g_pollUrl.empty() || u.rfind(g_pollUrl + kCountsPath, 0) != 0) return S_OK;
        std::string html = saracounts::countsPageHtml();
        ComPtr<IStream> body;
        body.Attach(SHCreateMemStream(reinterpret_cast<const BYTE*>(html.data()), (UINT)html.size()));
        ComPtr<ICoreWebView2WebResourceResponse> resp;
        if (g_env && SUCCEEDED(g_env->CreateWebResourceResponse(body.Get(), 200, L"OK", saracounts::countsPageHeaders(), &resp))) a->put_Response(resp.Get());
        return S_OK;
      }).Get(), nullptr);
      // Only that page ever loads here; nothing opens windows.
      g_pollWeb->add_NavigationStarting(Callback<ICoreWebView2NavigationStartingEventHandler>([](ICoreWebView2*, ICoreWebView2NavigationStartingEventArgs* a) -> HRESULT {
        LPWSTR uri = nullptr;
        a->get_Uri(&uri);
        std::wstring u = uri ? uri : L"";
        CoTaskMemFree(uri);
        if (g_pollUrl.empty() || u.rfind(g_pollUrl + kCountsPath, 0) != 0) a->put_Cancel(TRUE);
        return S_OK;
      }).Get(), nullptr);
      g_pollWeb->add_NewWindowRequested(Callback<ICoreWebView2NewWindowRequestedEventHandler>([](ICoreWebView2*, ICoreWebView2NewWindowRequestedEventArgs* a) -> HRESULT {
        a->put_Handled(TRUE);
        return S_OK;
      }).Get(), nullptr);
      g_pollWeb->add_WebMessageReceived(Callback<ICoreWebView2WebMessageReceivedEventHandler>([id](ICoreWebView2*, ICoreWebView2WebMessageReceivedEventArgs* a) -> HRESULT {
        LPWSTR json = nullptr, src = nullptr;
        a->get_WebMessageAsJson(&json);
        a->get_Source(&src);
        std::wstring j = json ? json : L"", s = src ? src : L"";
        CoTaskMemFree(json);
        CoTaskMemFree(src);
        if (id != g_pollId || g_pollUrl.empty() || s.rfind(g_pollUrl + kCountsPath, 0) != 0) return S_OK;
        auto m = parseFlatJson(j);
        if (m[L"m"] == L"counts") onCounts(id, m);
        PostMessageW(g_wnd, WM_APP_COUNTS, 0, 0);  // closed from the message loop, not inside its own event
        return S_OK;
      }).Get(), nullptr);
      // Her service worker answers every navigation on her address with its own fetch (see ensureQuickAsk).
      std::wstring target = page;
      auto go = [target](HRESULT, LPCWSTR) -> HRESULT {
        if (g_pollWeb) g_pollWeb->Navigate(target.c_str());
        return S_OK;
      };
      HRESULT hr = g_pollWeb->CallDevToolsProtocolMethod(L"Network.enable", L"{}", Callback<ICoreWebView2CallDevToolsProtocolMethodCompletedHandler>([go](HRESULT, LPCWSTR) -> HRESULT {
                                                           if (!g_pollWeb || FAILED(g_pollWeb->CallDevToolsProtocolMethod(L"Network.setBypassServiceWorker", L"{\"bypass\":true}",
                                                                                                                         Callback<ICoreWebView2CallDevToolsProtocolMethodCompletedHandler>(go).Get())))
                                                             go(E_FAIL, nullptr);
                                                           return S_OK;
                                                         }).Get());
      if (FAILED(hr)) g_pollWeb->Navigate(page.c_str());
      return S_OK;
    });
    // Its own profile (s1: the default one, as for the main window), so its own sign-in.
    ComPtr<ICoreWebView2Environment10> env10;
    if (id != L"s1" && SUCCEEDED(g_env.As(&env10))) {
      ComPtr<ICoreWebView2ControllerOptions> opts;
      if (SUCCEEDED(env10->CreateCoreWebView2ControllerOptions(&opts))) {
        opts->put_ProfileName((L"sara-" + id).c_str());
        if (FAILED(env10->CreateCoreWebView2ControllerWithOptions(g_pollWnd, opts.Get(), done.Get()))) PostMessageW(g_wnd, WM_APP_COUNTS, 0, 0);
        return;
      }
    }
    if (FAILED(g_env->CreateCoreWebView2Controller(g_pollWnd, done.Get()))) PostMessageW(g_wnd, WM_APP_COUNTS, 0, 0);
    return;
  }
}
// ---------- U2.11 end ----------

/** Menu text: '&' would underline the next letter. */
static std::wstring menuText(const std::wstring& s) {
  std::wstring o;
  for (wchar_t c : s) {
    if (c == L'&') o += L"&&";
    else if (c != L'\t') o += c;
  }
  return o;
}

/** A saved server as the tray menu and pages show it: "🌸 Sara (host)", or just the host. */
static std::wstring serverLabel(const Profile& p) {
  std::wstring host = hostOfUrl(p.url);
  std::wstring label = (p.emoji.empty() ? L"" : p.emoji + L" ") + p.name;
  return lower(p.name) == lower(host) ? label : label + L"  (" + host + L")";
}

/** Phase 75 stage 3: the tray menu (and the window's other menus) dark while the page shows Night.
 *  uxtheme's unnamed exports: SetPreferredAppMode (ordinal 135, Windows 10 1903+), AllowDarkModeForWindow
 *  (133) and FlushMenuThemes (136). Older Windows, or a uxtheme without them: the normal light menu. */
static void themeMenus() {
  if (windowsBuild() < 18362) return;
  static HMODULE ux = LoadLibraryExW(L"uxtheme.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
  if (!ux) return;
  using SetPreferredAppModeFn = int(WINAPI*)(int);
  using AllowDarkModeForWindowFn = BOOL(WINAPI*)(HWND, BOOL);
  using FlushMenuThemesFn = void(WINAPI*)();
  static auto setMode = reinterpret_cast<SetPreferredAppModeFn>(reinterpret_cast<void*>(GetProcAddress(ux, MAKEINTRESOURCEA(135))));
  static auto allowWindow = reinterpret_cast<AllowDarkModeForWindowFn>(reinterpret_cast<void*>(GetProcAddress(ux, MAKEINTRESOURCEA(133))));
  static auto flush = reinterpret_cast<FlushMenuThemesFn>(reinterpret_cast<void*>(GetProcAddress(ux, MAKEINTRESOURCEA(136))));
  if (!setMode) return;
  setMode(g_day ? 3 : 2);  // 2 = ForceDark, 3 = ForceLight (follows the page, not the system)
  if (allowWindow && g_wnd) allowWindow(g_wnd, g_day ? FALSE : TRUE);
  if (flush) flush();
}

/** The tray menu, the same order as the Mac's menu bar menu:
 *    her face · mood | Ask Sara… | Now (jobs, approvals) |
 *    Open Sara · Settings… | Your Saras ▸ | Start with Windows · Quick ask shortcut ▸ · Help | Quit Sara */
static void reply(const std::wstring& id, const std::wstring& resultJson, const std::wstring& error = L"");
static void openView(const wchar_t* view);

// ---------- Phase 126: Hey Sara (docs/design/WAKE.md §4, §6.1) ----------
// The detector (wake.cpp) runs in this tray app only, for the signed-in Windows user; the quick-ask
// page does every server call (claim, turn, her voice) with the sign-in it already has, so this side
// never holds the cookie. States: off → asleep (dim dot) → woken/hearing/thinking/speaking (bright)
// → asleep; paused (grey) with a reason. Prefs in desktop.ini: wakeOn, wakeSens, wakeChime,
// wakePersonal, wakeLocked, wakeMic, talkShortcut. Off by default; only this device switches it on.
static const int kTalkHotkeyId = 2;
static const UINT WM_APP_WAKE = WM_APP + 20;
static const UINT_PTR kWakeTryTimer = 21, kWakePauseTimer = 22;
enum : UINT { ID_WAKE_TALK = 4000, ID_WAKE_ON, ID_WAKE_PAUSE, ID_WAKE_RESUME, ID_WAKE_SETTINGS };
struct WakeMsg {
  int kind;  // 1 detected, 2 recorded, 3 failed, 4 installed
  std::string label;
  std::vector<short> samples;
  std::wstring text;
  std::wstring replyId;
  bool ok = false;
};
static std::wstring g_wakeState = L"off", g_wakeReason;
static std::string g_wakeLines;               // the keyword lines from /api/wake/config (with the stop lines)
static std::map<std::string, std::wstring> g_wakeCompanion;  // W1 → companion id
static bool g_wakeServerOn = true, g_wakeLocked = false, g_wakeInstalling = false, g_wakeTalking = false;
static std::wstring g_wakeServerPause;
static ULONGLONG g_wakePauseUntil = 0;
static std::vector<std::string> g_wakeTryHits;
static std::wstring g_wakeTryReply;
static HICON g_iconDim = nullptr, g_iconBright = nullptr, g_iconGrey = nullptr, g_iconPlain = nullptr;

static bool wakePref(const wchar_t* k, bool def) { std::wstring v = getPref(k, def ? L"1" : L"0"); return v == L"1"; }
static const Shortcut* talkShortcut() {
  std::wstring id = getPref(L"talkShortcut", L"ctrl+alt+space");
  for (auto& sc : kShortcuts)
    if (id == sc.id && id != shortcutId()) return &sc;
  return nullptr;
}
static void registerTalkShortcut() {
  if (!g_wnd) return;
  UnregisterHotKey(g_wnd, kTalkHotkeyId);
  const Shortcut* sc = talkShortcut();
  if (sc && !RegisterHotKey(g_wnd, kTalkHotkeyId, sc->mods | MOD_NOREPEAT, sc->vk)) logLine(std::wstring(L"talk shortcut: ") + sc->label + L" is used by another app");
}
/** The tray icon with a dot in its corner: a second icon made at start (dim, bright, grey). */
static HICON dotIcon(COLORREF c) {
  int cx = GetSystemMetrics(SM_CXSMICON), cy = GetSystemMetrics(SM_CYSMICON);
  HICON base = baseIcon(cx);  // 3.5.2: her face when the server has one
  BITMAPV5HEADER bi{};
  bi.bV5Size = sizeof(bi);
  bi.bV5Width = cx;
  bi.bV5Height = -cy;
  bi.bV5Planes = 1;
  bi.bV5BitCount = 32;
  bi.bV5Compression = BI_BITFIELDS;
  bi.bV5RedMask = 0x00FF0000;
  bi.bV5GreenMask = 0x0000FF00;
  bi.bV5BlueMask = 0x000000FF;
  bi.bV5AlphaMask = 0xFF000000;
  void* bits = nullptr;
  HDC dc = GetDC(nullptr);
  HBITMAP color = CreateDIBSection(dc, reinterpret_cast<BITMAPINFO*>(&bi), DIB_RGB_COLORS, &bits, nullptr, 0);
  ReleaseDC(nullptr, dc);
  HDC mem = CreateCompatibleDC(nullptr);
  HGDIOBJ old = SelectObject(mem, color);
  memset(bits, 0, (size_t)cx * cy * 4);
  DrawIconEx(mem, 0, 0, base, cx, cy, 0, nullptr, DI_NORMAL);
  SelectObject(mem, old);
  DeleteDC(mem);
  auto* px = static_cast<DWORD*>(bits);
  int r = std::max(3, cx * 3 / 10), ox = cx - r - 1, oy = cy - r - 1;
  for (int y = 0; y < cy; y++)
    for (int x = 0; x < cx; x++) {
      int dx = x - ox, dy = y - oy, d2 = dx * dx + dy * dy;
      if (d2 <= r * r) px[y * cx + x] = 0xFF000000 | (GetRValue(c) << 16) | (GetGValue(c) << 8) | GetBValue(c);
      else if (d2 <= (r + 1) * (r + 1)) px[y * cx + x] = 0xFF202020;
    }
  HBITMAP mask = CreateBitmap(cx, cy, 1, 1, nullptr);
  ICONINFO ii{TRUE, 0, 0, mask, color};
  HICON out = CreateIconIndirect(&ii);
  DeleteObject(mask);
  DeleteObject(color);
  DestroyIcon(base);
  return out;
}
static void wakeTray() {
  if (!g_iconPlain) {
    g_iconPlain = g_tray.hIcon;
    g_iconDim = dotIcon(RGB(120, 110, 170));
    g_iconBright = dotIcon(RGB(255, 196, 64));
    g_iconGrey = dotIcon(RGB(140, 140, 140));
  }
  const std::wstring& st = g_wakeState;
  g_tray.hIcon = st == L"off" ? g_iconPlain : st == L"asleep" ? g_iconDim : st == L"paused" ? g_iconGrey : g_iconBright;
  g_tray.uFlags = NIF_ICON | NIF_TIP;
  std::wstring tip = st == L"off" ? companionName() : st == L"paused" ? L"Hey Sara is paused" + (g_wakeReason.empty() ? L"" : L" (" + g_wakeReason + L")") : st == L"asleep" ? L"Listening for \u201CHey Sara\u201D \u00B7 Pause from this menu" : L"Sara is listening\u2026";
  wcsncpy_s(g_tray.szTip, tip.c_str(), _TRUNCATE);
  Shell_NotifyIconW(NIM_MODIFY, &g_tray);
  logLine(L"hey sara: " + st + (g_wakeReason.empty() ? L"" : L" (" + g_wakeReason + L")"));
}
/** 3.5.2: the tray icon and its dot variants again (her face came, changed or went). */
static void rebuildTrayIcons() {
  if (!g_tray.hWnd) return;
  HICON olds[] = {g_iconPlain, g_iconDim, g_iconBright, g_iconGrey};
  HICON was = g_tray.hIcon;
  g_iconPlain = baseIcon(GetSystemMetrics(SM_CXSMICON));
  g_iconDim = dotIcon(RGB(120, 110, 170));
  g_iconBright = dotIcon(RGB(255, 196, 64));
  g_iconGrey = dotIcon(RGB(140, 140, 140));
  const std::wstring& st = g_wakeState;
  g_tray.hIcon = st == L"off" ? g_iconPlain : st == L"asleep" ? g_iconDim : st == L"paused" ? g_iconGrey : g_iconBright;
  g_tray.uFlags = NIF_ICON;
  Shell_NotifyIconW(NIM_MODIFY, &g_tray);
  for (HICON h : olds) if (h) DestroyIcon(h);
  if (was && std::find(std::begin(olds), std::end(olds), was) == std::end(olds)) DestroyIcon(was);
}
static void wakeSetState(const std::wstring& st, const std::wstring& reason = L"") {
  if (st == g_wakeState && reason == g_wakeReason) return;
  g_wakeState = st;
  g_wakeReason = reason;
  wakeTray();
  voicePillSync();
}
static sarawake::Events wakeEvents() {
  sarawake::Events ev;
  ev.detected = [](const std::string& label) { PostMessageW(g_wnd, WM_APP_WAKE, 0, (LPARAM) new WakeMsg{1, label}); };
  ev.recorded = [](std::vector<short> samples) {
    auto* m = new WakeMsg{2};
    m->samples = std::move(samples);
    PostMessageW(g_wnd, WM_APP_WAKE, 0, (LPARAM)m);
  };
  ev.failed = [](const std::wstring& why) {
    auto* m = new WakeMsg{3};
    m->text = why;
    PostMessageW(g_wnd, WM_APP_WAKE, 0, (LPARAM)m);
  };
  return ev;
}
/** Starts or stops listening so it matches the switch, the pauses and the server's word. */
static void wakeApply() {
  std::wstring pause;
  if (!wakePref(L"wakeOn", false)) {
    sarawake::stop();
    return wakeSetState(L"off");
  }
  if (!g_wakeServerOn) pause = L"off on the server";
  else if (!g_wakeServerPause.empty()) pause = g_wakeServerPause;
  else if (g_wakeLocked && wakePref(L"wakeLocked", true)) pause = L"locked";
  else if (g_wakePauseUntil && GetTickCount64() < g_wakePauseUntil) pause = L"hour";
  else if (g_wakeLines.empty()) pause = L"offline";
  if (!pause.empty() && g_wakeTryHits.empty() && g_wakeTryReply.empty()) {
    sarawake::stop();  // paused means the microphone is closed, not muted
    return wakeSetState(L"paused", pause);
  }
  if (sarawake::running()) {
    if (g_wakeState == L"off" || g_wakeState == L"paused") wakeSetState(L"asleep");
    return;
  }
  std::wstring err;
  if (!sarawake::start(sarawake::packDir(), g_wakeLines, getPref(L"wakeMic"), wakeEvents(), err)) {
    logLine(L"hey sara: " + err);
    return wakeSetState(L"paused", L"pack");
  }
  wakeSetState(L"asleep");
}
static std::wstring wakeStateJson() {
  std::wstring mics = L"[";
  for (auto& m : sarawake::microphones()) mics += (mics.size() > 1 ? L"," : L"") + std::wstring(L"{\"id\":\"") + jsonEscape(m.first) + L"\",\"name\":\"" + jsonEscape(m.second) + L"\"}";
  mics += L"]";
  std::wstring keys = L"[";
  for (auto& sc : kShortcuts)
    if (shortcutId() != sc.id) keys += (keys.size() > 1 ? L"," : L"") + std::wstring(L"{\"id\":\"") + sc.id + L"\",\"label\":\"" + sc.label + L"\"}";
  keys += L",{\"id\":\"off\",\"label\":\"Off\"}]";
  wchar_t host[MAX_COMPUTERNAME_LENGTH + 1];
  DWORD n = MAX_COMPUTERNAME_LENGTH + 1;
  if (!GetComputerNameW(host, &n)) wcscpy_s(host, L"Windows PC");
  bool ready = sarawake::packReady(sarawake::packDir());
  std::wstring st = g_wakeInstalling ? L"paused" : g_wakeState;
  return L"{\"available\":true,\"on\":" + std::wstring(wakePref(L"wakeOn", false) ? L"true" : L"false") + L",\"state\":\"" + st + L"\",\"reason\":\"" + jsonEscape(g_wakeInstalling ? L"pack" : g_wakeReason) +
         L"\",\"pack\":{\"installed\":" + (ready ? L"true" : L"false") + L",\"mb\":" + std::to_wstring(sarawake::packDownloadBytes() / 1000000) + L"},\"mics\":" + mics + L",\"mic\":\"" + jsonEscape(getPref(L"wakeMic")) + L"\",\"sensitivity\":\"" +
         jsonEscape(getPref(L"wakeSens", L"normal")) + L"\",\"chime\":" + (wakePref(L"wakeChime", true) ? L"true" : L"false") + L",\"personal\":" + (wakePref(L"wakePersonal", false) ? L"true" : L"false") + L",\"locked\":" +
         (wakePref(L"wakeLocked", true) ? L"true" : L"false") + L",\"shortcut\":\"" + jsonEscape(getPref(L"talkShortcut", L"ctrl+alt+space")) + L"\",\"shortcuts\":" + keys + L",\"label\":\"" + jsonEscape(host) + L"\",\"platform\":\"windows\"}";
}
static void quickJs(const std::wstring& js) {
  if (g_qaReady && g_qaWeb) g_qaWeb->ExecuteScript(js.c_str(), nullptr);
}
static void wakeBackToSleep(bool chimeNow) {
  g_wakeTalking = false;
  if (!sarawake::running()) return wakeApply();
  if (chimeNow && wakePref(L"wakeChime", true)) sarawake::chime(false);
  sarawake::setMode(sarawake::Mode::Asleep);
  wakeSetState(L"asleep");
}
/** Talk to Sara (the shortcut or the tray): no phrase, no download; the page records. */
static void wakeTalk() {
  if (g_server.empty()) return showWindow();
  if (wakePref(L"wakeChime", true)) sarawake::chime(true);
  g_wakeTalking = true;
  if (sarawake::running()) sarawake::setMode(sarawake::Mode::Off);
  wakeSetState(L"hearing");
  showQuickAsk();
  quickJs(L"window.saraQuick&&saraQuick.talk&&saraQuick.talk()");
}
static void onWakeMsg(WakeMsg* m) {
  std::unique_ptr<WakeMsg> own(m);
  if (m->kind == 1) {
    if (!g_wakeTryReply.empty()) {
      g_wakeTryHits.push_back(m->label);
      return;
    }
    if (m->label == "STOP") return quickJs(L"window.saraQuick&&saraQuick.stopSpeaking&&saraQuick.stopSpeaking()");
    if (g_wakeState != L"asleep") return;
    sarawake::setMode(sarawake::Mode::Off);  // nothing is fed until the page has the claim
    if (wakePref(L"wakeChime", true)) sarawake::chime(true);
    wakeSetState(L"woken");
    showQuickAsk();
    std::wstring label(m->label.begin(), m->label.end());
    quickJs(L"window.saraQuick&&saraQuick.woken&&saraQuick.woken({label:\"" + jsonEscape(label) + L"\",companion:\"" + jsonEscape(g_wakeCompanion[m->label]) + L"\"})");
  } else if (m->kind == 2) {
    if (m->samples.empty()) {
      quickJs(L"window.saraQuick&&saraQuick.hidden()");
      return wakeBackToSleep(true);
    }
    wakeSetState(L"thinking");
    std::string wav = sarawake::wavBytes(m->samples);
    DWORD len = 0;
    CryptBinaryToStringA(reinterpret_cast<const BYTE*>(wav.data()), (DWORD)wav.size(), CRYPT_STRING_BASE64 | CRYPT_STRING_NOCRLF, nullptr, &len);
    std::string b64(len, '\0');
    CryptBinaryToStringA(reinterpret_cast<const BYTE*>(wav.data()), (DWORD)wav.size(), CRYPT_STRING_BASE64 | CRYPT_STRING_NOCRLF, b64.data(), &len);
    b64.resize(len);
    quickJs(L"window.saraQuick&&saraQuick.heard(\"" + std::wstring(b64.begin(), b64.end()) + L"\")");
  } else if (m->kind == 3) {
    wakeSetState(L"paused", m->text);
    if (m->text == L"mic") notifyPlain(L"Hey Sara can't use the microphone", L"Windows is blocking the microphone for desktop apps: Settings \u2192 Privacy & security \u2192 Microphone.");
  } else if (m->kind == 4) {
    g_wakeInstalling = false;
    if (!m->ok) {
      setPref(L"wakeOn", L"0");
      reply(m->replyId, L"", m->text);
    } else {
      setPref(L"wakeOn", L"1");
      wakeApply();
      reply(m->replyId, wakeStateJson());
    }
    wakeTray();
  }
}
/** From the quick-ask page: {a:'wake', what: claimed | speaking | done | config}. */
static void onQuickWake(std::map<std::wstring, std::wstring>& m) {
  const std::wstring& what = m[L"what"];
  if (what == L"claimed") {
    if (g_wakeTalking) return;
    wakeSetState(L"hearing");
    sarawake::setMode(sarawake::Mode::Recording);
  } else if (what == L"thinking") {
    if (g_wakeTalking || g_wakeState == L"hearing") wakeSetState(L"thinking");  // the recording went to her
  } else if (what == L"speaking") {
    wakeSetState(L"speaking");
    if (sarawake::running()) sarawake::setMode(sarawake::Mode::Speaking);  // only "stop" is listened for
  } else if (what == L"done") {
    wakeBackToSleep(m[L"why"] != L"lost" && m[L"why"] != L"reply");  // a typed question's spoken reply: no chime
  } else if (what == L"config") {
    // The page's poll of /api/wake/config (every 60 s): the lines, the server's word, a remote off.
    std::wstring lines = m[L"lines"];
    int n = WideCharToMultiByte(CP_UTF8, 0, lines.c_str(), (int)lines.size(), nullptr, 0, nullptr, nullptr);
    std::string u8(n, '\0');
    WideCharToMultiByte(CP_UTF8, 0, lines.c_str(), (int)lines.size(), u8.data(), n, nullptr, nullptr);
    bool changed = u8 != g_wakeLines;
    g_wakeLines = u8;
    g_wakeCompanion.clear();
    std::wstring map = m[L"map"];  // "W1=main;W2=mira"
    for (size_t a = 0; a < map.size();) {
      size_t b = map.find(L';', a);
      std::wstring kv = map.substr(a, b == std::wstring::npos ? std::wstring::npos : b - a);
      size_t eq = kv.find(L'=');
      if (eq != std::wstring::npos) g_wakeCompanion[std::string(kv.begin(), kv.begin() + eq)] = kv.substr(eq + 1);
      if (b == std::wstring::npos) break;
      a = b + 1;
    }
    g_wakeServerOn = m[L"server"] != L"off";
    g_wakeServerPause = m[L"paused"];
    if (m[L"on"] == L"0" && wakePref(L"wakeOn", false) && m[L"known"] == L"1") {
      setPref(L"wakeOn", L"0");  // switched off from another of his devices (or everywhere)
      notifyPlain(L"Hey Sara is off on this computer", L"It was switched off from another of your devices. Switch it on again in Sara's Settings \u2192 Hey Sara.");
    }
    if (changed && sarawake::running()) sarawake::setKeywords(g_wakeLines);
    wakeApply();
  }
}
// ---------- Quick ask anywhere: selected text, this window, push-to-talk, spoken replies ----------
// (docs/desktop.md "Quick ask anywhere"). The quick-ask shortcut remembers the app in front and reads
// what's selected there (quick-context.cpp: UI Automation, then a Ctrl+C with the clipboard put back;
// never a password field, Sara's own or a hidden window); the page shows it as a removable chip, and
// "This window" asks for one picture of that app (hands-screen's capture). Nothing is sent until Send.
// The talk shortcut held down is push-to-talk (records while held, sends when let go, Esc cancels).
// "Speak her replies" (tray, off by default) has the quick-ask page speak typed answers through the
// server's /api/voice/speak, so she talks with the main window closed; the pill shows listening /
// thinking / speaking while quick ask isn't in front.
static const UINT_PTR kPttTimer = 23;
enum : UINT { ID_SPEAK_REPLIES = 4010, ID_QA_SELECTION };
static HWND g_qaFront = nullptr;  // the app that was in front when the shortcut was pressed
static bool g_pttHeld = false;
static UINT g_pttVk = 0;
static ULONGLONG g_pttAt = 0;

static void quickAskFound(const saractx::Picked& p) {
  g_qaFront = p.window;
  // looked: it read (or tried to read) that app's selection, so "Nothing selected in …" can say so.
  g_qaContext = L"{\"app\":\"" + jsonEscape(p.app) + L"\",\"window\":" + (p.window ? L"true" : L"false") + L",\"text\":\"" + jsonEscape(p.text) + L"\",\"via\":\"" + p.via +
                L"\",\"skipped\":\"" + p.skipped + L"\",\"looked\":" + (p.path.empty() ? L"false" : L"true") + L"}";
  // The log says how, never what: the app, the way it was read and how long it was.
  logLine(L"quick ask: " + (p.app.empty() ? L"no app" : p.app) + L": " + (p.text.empty() ? L"nothing selected" : std::to_wstring(p.text.size()) + L" characters selected") + L" (" + p.path +
          (p.skipped.empty() ? L"" : L"; skipped: " + p.skipped) + L")");
  showQuickAsk();
}
// 3.5.1: the selection in Sara's own page (the main window): the text selected in the page, or in its
// message box (never a password field), read with a short time limit; masked and capped like the rest.
static const wchar_t* kPageSelectionJs =
    L"(()=>{try{const a=document.activeElement;let t='';"
    L"if(a&&(a.tagName==='TEXTAREA'||(a.tagName==='INPUT'&&/^(text|search|url|email|tel)$/i.test(a.type)))&&a.selectionEnd>a.selectionStart)t=a.value.slice(a.selectionStart,a.selectionEnd);"
    L"else t=String(getSelection()||'');return{t:t.slice(0,8000)}}catch(e){return{t:''}}})()";
static bool g_qaPageWaiting = false;
static UINT_PTR g_qaPageTimer = 0;
static void quickAskPageDone(const std::wstring& text, const wchar_t* path) {
  if (!g_qaPageWaiting) return;  // already answered (or timed out)
  g_qaPageWaiting = false;
  if (g_qaPageTimer) KillTimer(nullptr, g_qaPageTimer);
  g_qaPageTimer = 0;
  saractx::Picked p;
  p.app = L"Sara";
  p.text = saractx::tidyText(text.substr(0, saractx::kMaxText));
  p.via = p.text.empty() ? L"" : L"page";
  p.path = path;
  quickAskFound(p);
}
static void quickAskFromPage() {
  if (g_qaPageWaiting) return;  // a second press while reading: the first answer opens it
  g_qaPageWaiting = true;
  g_qaPageTimer = SetTimer(nullptr, 0, 400, [](HWND, UINT, UINT_PTR, DWORD) { quickAskPageDone(L"", L"page: no answer in time"); });
  HRESULT hr = g_web->ExecuteScript(kPageSelectionJs, Callback<ICoreWebView2ExecuteScriptCompletedHandler>([](HRESULT r, LPCWSTR result) -> HRESULT {
                                       quickAskPageDone(SUCCEEDED(r) && result ? parseFlatJson(result)[L"t"] : std::wstring(), L"page");
                                       return S_OK;
                                     }).Get());
  if (FAILED(hr)) quickAskPageDone(L"", L"page: not readable");
}

static void quickAskHotkey() {
  if (quickAskVisible() && GetForegroundWindow() == g_qa) return hideQuickAsk();
  if (g_server.empty()) return showWindow();
  HWND fg = GetForegroundWindow();
  saractx::Read read = !prefOn(L"quickAskSelection", true) ? saractx::kReadNone : prefOn(L"quickAskCopy", true) ? saractx::kReadAll : saractx::kReadUia;
  // 3.5.1: Sara's own main window in front: what is selected in her page (her other windows, like
  // the approval cards, are still skipped by pick).
  if (fg && g_wnd && GetAncestor(fg, GA_ROOT) == g_wnd && g_web && read != saractx::kReadNone) return quickAskFromPage();
  saractx::pick(fg, read, quickAskFound);
}
static void quickWindowShot() {
  std::string url;
  int w = 0, h = 0;
  std::wstring why;
  if (!g_qaFront || !saractx::captureWindow(g_qaFront, url, w, h, why)) {
    if (why.empty()) why = L"There was no other app in front when you pressed the shortcut.";
    return quickJs(L"window.saraQuick&&saraQuick.picture({error:\"" + jsonEscape(why) + L"\"})");
  }
  logLine(L"quick ask: a picture of " + saractx::appLabel(g_qaFront) + L" (" + std::to_wstring(w) + L"x" + std::to_wstring(h) + L")");
  quickJs(L"window.saraQuick&&saraQuick.picture({data:\"" + std::wstring(url.begin(), url.end()) + L"\",w:" + std::to_wstring(w) + L",h:" + std::to_wstring(h) + L"})");
}
static void voicePillSync() {
  const std::wstring& st = g_wakeState;
  bool active = st == L"woken" || st == L"hearing" || st == L"thinking" || st == L"speaking";
  if (!active || (quickAskVisible() && GetForegroundWindow() == g_qa)) return sarapill::hide();  // quick ask in front shows it itself
  std::wstring kind = st == L"thinking" ? L"thinking" : st == L"speaking" ? L"speaking" : L"listening";
  std::wstring text = kind == L"thinking" ? L"Thinking\u2026" : kind == L"speaking" ? L"Speaking \u00B7 click to stop" : g_pttHeld ? L"Listening \u00B7 let go to send" : L"Listening\u2026";
  static bool hooked = false;
  if (!hooked) {
    hooked = true;
    sarapill::onClick([] {
      if (g_wakeState == L"speaking") quickJs(L"window.saraQuick&&saraQuick.stopSpeaking&&saraQuick.stopSpeaking()");
      else showQuickAsk();
    });
  }
  sarapill::show(kind, text);
}
static void talkHotkey() {
  bool starting = !g_wakeTalking;
  wakeTalk();
  const Shortcut* sc = talkShortcut();
  if (!starting || !sc || !g_wakeTalking) return;
  g_pttVk = sc->vk;
  g_pttAt = GetTickCount64();
  g_pttHeld = false;
  SetTimer(g_wnd, kPttTimer, 40, nullptr);
}
static void pttTick() {
  if (GetAsyncKeyState(VK_ESCAPE) & 0x8000) {
    KillTimer(g_wnd, kPttTimer);
    g_pttHeld = false;
    return quickJs(L"window.saraQuick&&saraQuick.cancelTalk&&saraQuick.cancelTalk()");
  }
  ULONGLONG held = GetTickCount64() - g_pttAt;
  if ((GetAsyncKeyState((int)g_pttVk) & 0x8000) && held < 125000) {
    if (!g_pttHeld && held > 350) {
      g_pttHeld = true;  // held, not tapped: push-to-talk (no stop on a pause; letting go sends)
      quickJs(L"window.saraQuick&&saraQuick.hold&&saraQuick.hold()");
      voicePillSync();
    }
    return;
  }
  KillTimer(g_wnd, kPttTimer);
  if (!g_pttHeld) return;  // a tap: the old way (stops by itself after a pause, or a second press)
  g_pttHeld = false;
  quickJs(L"window.saraQuick&&saraQuick.release&&saraQuick.release()");
  voicePillSync();
}
static void toggleSpeakReplies() {
  bool on = !prefOn(L"speakReplies", false);
  setPref(L"speakReplies", on ? L"1" : L"0");
  quickJs(std::wstring(L"window.saraQuick&&saraQuick.setSpeak&&saraQuick.setSpeak(") + (on ? L"true" : L"false") + L")");
}
static void quickAskMenu(HMENU m, bool grey) {
  AppendMenuW(m, MF_STRING | (prefOn(L"speakReplies", false) ? MF_CHECKED : 0) | (grey ? MF_GRAYED : 0), ID_SPEAK_REPLIES, L"Speak her replies");
  AppendMenuW(m, MF_STRING | (prefOn(L"quickAskSelection", true) ? MF_CHECKED : 0), ID_QA_SELECTION, L"Quick ask includes selected text");
}
// ---------- V4.5: the screen companion (docs/desktop.md "Screen companion", screen-watch.h) ----------
// Off by default (Settings -> This computer). While on, every 5 s a worker thread reads the window in
// front ON THIS COMPUTER (sarawatch::lookAt: title, program, control names; never hidden or Sara's own
// windows, password fields or typed values) and the watch decides. An offer shows as the quick-ask
// page's small bubble without taking the focus; it goes away by itself after 30 s. Nothing is written
// or sent: the log says only that an offer was shown, and only "Help with this" puts the line into the
// quick-ask box, where the person still presses Ask. Pause: the bubble, the tray menu or Settings.
static const UINT WM_APP_SCREEN = WM_APP + 32;  // a look from the worker thread (lp = sarawatch::Look*)
static const UINT_PTR kScreenTimer = 33, kScreenHideTimer = 34;
enum : UINT { ID_SCREEN_PAUSE = 4020, ID_SCREEN_RESUME, ID_ALWAYS_OFF };  // ID_ALWAYS_OFF: W0.5
static sarawatch::Watch g_watch;
static std::atomic<bool> g_watchBusy{false};
static bool g_offerShown = false;
static long long nowMs() { return (long long)GetTickCount64(); }
static void screenSync() {
  g_watch.on = prefOn(L"screenCompanion", false);
  if (g_watch.on) SetTimer(g_wnd, kScreenTimer, sarawatch::kEveryMs, nullptr);
  else KillTimer(g_wnd, kScreenTimer);
}
static std::wstring screenPrefsJson() {
  long long left = g_watch.pausedFor(nowMs());
  return std::wstring(L",\"screenCompanion\":") + (prefOn(L"screenCompanion", false) ? L"true" : L"false") + L",\"screenPausedMin\":" + std::to_wstring((left + 59999) / 60000);
}
static void screenTick() {
  if (!g_watch.on || g_watch.pausedFor(nowMs()) > 0 || g_watchBusy || quickAskVisible() || g_server.empty()) return;
  HWND fg = GetForegroundWindow();
#ifdef SARA_TEST_HOOKS
  // Test builds: SARA_TEST_SCREEN_TITLE looks at that fake window instead of the one in front, so a live
  // check never needs the focus and never reads anyone's real window.
  wchar_t testTitle[256];
  if (GetEnvironmentVariableW(L"SARA_TEST_SCREEN_TITLE", testTitle, 256)) fg = FindWindowW(nullptr, testTitle);
#endif
  if (!fg || fg == g_wnd || fg == g_qa) return;
  g_watchBusy = true;
  HWND to = g_wnd;
  std::thread([fg, to] {
    HRESULT co = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    auto* look = new sarawatch::Look(sarawatch::lookAt(fg));
    if (SUCCEEDED(co)) CoUninitialize();
    if (!PostMessageW(to, WM_APP_SCREEN, 0, (LPARAM)look)) {
      delete look;
      g_watchBusy = false;
    }
  }).detach();
}
static void screenLooked(sarawatch::Look* raw) {
  std::unique_ptr<sarawatch::Look> look(raw);
  g_watchBusy = false;
  if (quickAskVisible()) return;  // he is using quick ask: no bubble over it
  sarawatch::Offer offer;
  if (!g_watch.check(*look, nowMs(), offer)) return;
  ensureQuickAsk();
  if (!g_qaReady || !g_qaWeb || !g_qaCtl) return;
  logLine(L"screen: offered help (" + offer.kind + L")");  // never the text or the program
  placeQuickAsk();
  styleQuickAsk();
  g_offerShown = true;
  SetWindowPos(g_qa, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
  ShowWindow(g_qa, SW_SHOWNOACTIVATE);  // the bubble never takes the focus from the window he is in
  g_qaCtl->put_IsVisible(TRUE);
  quickJs(std::wstring(L"window.saraQuick&&saraQuick.offer&&saraQuick.offer({theme:'") + (g_day ? L"day" : L"night") + L"',solid:" + (g_qaAcrylic ? L"false" : L"true") +
          L",kind:\"" + jsonEscape(offer.kind) + L"\",app:\"" + jsonEscape(offer.app) + L"\",line:\"" + jsonEscape(offer.line) + L"\"})");
  SetTimer(g_wnd, kScreenHideTimer, 30000, nullptr);
}
/** The bubble's buttons: help (the quick-ask box with that line, typing ready), dismiss, pause for 1 hour. */
static void screenOfferAct(const std::wstring& act) {
  KillTimer(g_wnd, kScreenHideTimer);
  g_offerShown = false;
  if (act == L"help" && g_qa && g_qaCtl) {
    g_qaShownAt = GetTickCount();
    SetForegroundWindow(g_qa);
    g_qaCtl->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
    return;
  }
  if (act == L"pause") g_watch.pause(3600000, nowMs());
  hideQuickAsk();
}
static void screenHideTick() {
  KillTimer(g_wnd, kScreenHideTimer);
  if (g_offerShown && GetForegroundWindow() != g_qa) hideQuickAsk();
  g_offerShown = false;
}
static void screenMenu(HMENU m) {
  if (!g_watch.on) return;
  bool paused = g_watch.pausedFor(nowMs()) > 0;
  AppendMenuW(m, MF_STRING, paused ? ID_SCREEN_RESUME : ID_SCREEN_PAUSE, paused ? L"Resume the screen companion" : L"Pause the screen companion for 1 hour");
}
/** From Settings → Hey Sara in the main window: SaraDesktop.call('wake', {op, key, value}). */
static void onWakeCall(const std::wstring& id, std::map<std::wstring, std::wstring>& m) {
  const std::wstring& op = m[L"op"];
  if (op == L"state") return reply(id, wakeStateJson());
  if (op == L"try") {
    g_wakeTryHits.clear();
    g_wakeTryReply = id;
    if (!sarawake::running()) {
      std::wstring err;
      std::string lines = g_wakeLines.empty() ? std::string("HH EY1 S EH1 R AH0 :1.5 #0.25 @W1\nHH EY1 S AA1 R AH0 :1.5 #0.25 @W1") : g_wakeLines;
      if (!sarawake::start(sarawake::packDir(), lines, getPref(L"wakeMic"), wakeEvents(), err)) {
        g_wakeTryReply.clear();
        return reply(id, L"", err);
      }
    }
    SetTimer(g_wnd, kWakeTryTimer, 20000, nullptr);
    return;
  }
  if (op != L"set") return reply(id, L"", L"unknown");
  const std::wstring& key = m[L"key"];
  const std::wstring& v = m[L"value"];
  if (key == L"on") {
    if (v == L"1" && !sarawake::packReady(sarawake::packDir())) {
      if (g_wakeInstalling) return reply(id, wakeStateJson());
      g_wakeInstalling = true;
      wakeTray();
      std::wstring rid = id;
      std::thread([rid] {
        std::wstring err;
        bool ok = sarawake::installPack(err, [](int) {});
        auto* msg = new WakeMsg{4};
        msg->ok = ok;
        msg->text = err;
        msg->replyId = rid;
        PostMessageW(g_wnd, WM_APP_WAKE, 0, (LPARAM)msg);
      }).detach();
      return;
    }
    setPref(L"wakeOn", v == L"1" ? L"1" : L"0");
  } else if (key == L"remove") {
    sarawake::removePack();
    setPref(L"wakeOn", L"0");
  } else if (key == L"shortcut") {
    setPref(L"talkShortcut", v);
    registerTalkShortcut();
  } else if (key == L"mic" || key == L"sensitivity") {
    setPref(key == L"mic" ? L"wakeMic" : L"wakeSens", v);
    sarawake::stop();
  } else if (key == L"chime" || key == L"personal" || key == L"locked") {
    setPref(key == L"chime" ? L"wakeChime" : key == L"personal" ? L"wakePersonal" : L"wakeLocked", v == L"1" ? L"1" : L"0");
  }
  wakeApply();
  reply(id, wakeStateJson());
}

static void trayMenu() {
  HMENU m = CreatePopupMenu();
  UINT needsServer = g_server.empty() ? MF_GRAYED : 0;
  g_menuNow = g_now.signedIn && !g_now.demo ? g_now.items : std::vector<NowItem>{};
  if (!g_server.empty()) {
    // Phase 75 stage 2: her face and mood at the top (a click opens the window).
    std::wstring head = menuText(g_now.name + (g_now.mood.empty() ? L"" : L" · " + g_now.mood));
    MENUITEMINFOW mi{sizeof(mi)};
    mi.fMask = MIIM_STRING | MIIM_ID | MIIM_FTYPE | (faceBitmap() ? MIIM_BITMAP : 0u);
    mi.fType = MFT_STRING;
    mi.wID = ID_HEADER;
    mi.dwTypeData = head.data();
    mi.hbmpItem = faceBitmap();
    InsertMenuItemW(m, 0, TRUE, &mi);
    // W0.5: while Always allow everything is on, its off switch is right under her name.
    if (g_now.always && g_now.signedIn && !g_now.demo) AppendMenuW(m, MF_STRING, ID_ALWAYS_OFF, L"Always allow is on \u2014 Turn off");
    // Quick ask: off on the demo (read-only) and until she's signed in.
    std::wstring ask = L"Ask " + menuText(g_now.name) + L"…" + (shortcutLabel().empty() || g_shortcutTaken ? L"" : L"\t" + shortcutLabel());
    AppendMenuW(m, MF_STRING | (g_now.demo || !g_now.signedIn ? MF_GRAYED : 0), ID_ASK, ask.c_str());
    // Phase 126: Talk to Sara (no phrase, no download) and the Hey Sara switch for this computer.
    {
      const Shortcut* ts = talkShortcut();
      std::wstring talk = std::wstring(L"Talk to Sara") + (ts ? std::wstring(L"\t") + ts->label : L"");
      AppendMenuW(m, MF_STRING | (g_now.demo || !g_now.signedIn ? MF_GRAYED : 0), ID_WAKE_TALK, talk.c_str());
      AppendMenuW(m, MF_STRING | (wakePref(L"wakeOn", false) ? MF_CHECKED : 0) | (g_now.demo || !g_now.signedIn ? MF_GRAYED : 0), ID_WAKE_ON, L"Listen for \u201CHey Sara\u201D");
      if (wakePref(L"wakeOn", false)) AppendMenuW(m, MF_STRING, g_wakePauseUntil ? ID_WAKE_RESUME : ID_WAKE_PAUSE, g_wakePauseUntil ? L"Resume Hey Sara" : L"Pause Hey Sara for 1 hour");
      AppendMenuW(m, MF_STRING, ID_WAKE_SETTINGS, L"Hey Sara settings\u2026");
      quickAskMenu(m, g_now.demo || !g_now.signedIn);  // Speak her replies · Include selected text
      screenMenu(m);                                    // V4.5: pause / resume the screen companion
    }
    if (g_now.signedIn && !g_now.demo) {
      // "Now": background jobs still running and approvals waiting (refreshed every 45 s).
      AppendMenuW(m, MF_SEPARATOR, 0, nullptr);
      AppendMenuW(m, MF_STRING | MF_GRAYED, 0, g_menuNow.empty() ? L"Now: nothing running" : L"Now");
      for (size_t i = 0; i < g_menuNow.size() && i < kNowMax; i++) {
        const NowItem& it = g_menuNow[i];
        if (it.kind == L"approval") {
          HMENU sub = CreatePopupMenu();
          AppendMenuW(sub, MF_STRING, ID_ALLOW0 + i, L"Allow");
          AppendMenuW(sub, MF_STRING, ID_DENY0 + i, L"Deny");
          AppendMenuW(sub, MF_SEPARATOR, 0, nullptr);
          AppendMenuW(sub, MF_STRING, ID_NOW0 + i, L"Open in " BRAND_W);
          AppendMenuW(m, MF_POPUP, (UINT_PTR)sub, menuText(it.text).c_str());  // "Wants to: …" ▸ Allow / Deny / Open
        } else {
          AppendMenuW(m, MF_STRING, ID_NOW0 + i, menuText(it.text).c_str());  // "Writing tests… 4 min" (opens its chat)
        }
      }
    }
    AppendMenuW(m, MF_SEPARATOR, 0, nullptr);
  }
  {
    // The app's own update (src/app-update.cpp).
    auto st = saraupdate::status();
    std::wstring how = updateHow();
    if (st.state == saraupdate::State::Ready) AppendMenuW(m, MF_STRING, ID_APP_UPDATE, (L"Update " BRAND_W L" app to " + st.latest).c_str());
    else if (st.state == saraupdate::State::Downloading) AppendMenuW(m, MF_STRING | MF_GRAYED, 0, (L"Downloading " BRAND_W L" app " + st.latest + L"\u2026").c_str());
    else if (st.state == saraupdate::State::Installing) AppendMenuW(m, MF_STRING | MF_GRAYED, 0, (L"Installing " BRAND_W L" app " + st.latest + L"\u2026").c_str());
    else if (st.state == saraupdate::State::Available && !st.latest.empty())
      AppendMenuW(m, MF_STRING, ID_APP_UPDATE, (how == L"server" ? BRAND_W L" " + st.latest + L" is out: Settings\u2026" : how == L"manual" ? L"Download " BRAND_W L" app " + st.latest + L"\u2026" : L"Update " BRAND_W L" app to " + st.latest).c_str());
    if (st.state >= saraupdate::State::Available && st.state <= saraupdate::State::Installing) AppendMenuW(m, MF_SEPARATOR, 0, nullptr);
  }
  AppendMenuW(m, MF_STRING, ID_OPEN, L"Open " BRAND_W);
  AppendMenuW(m, MF_STRING | needsServer, ID_SETTINGS, L"Settings…");
  // Phase 87: Stop her on this computer, and switch "Let Sara use this computer" off.
  if (handsOn()) {
    // Phase 88: "Connected to Sara at …" (or what's wrong), Resume after a takeover, her own log.
    std::wstring status = sarahands::statusLine();
    if (!status.empty()) AppendMenuW(m, MF_STRING | MF_GRAYED, ID_HANDS_STATUS, status.c_str());
    AppendMenuW(m, MF_STRING | (sarahands::connected() ? 0 : MF_GRAYED), ID_HANDS_STOP, L"Stop Sara on this computer\tCtrl+Alt+Esc");
    if (sarahands::paused()) AppendMenuW(m, MF_STRING, ID_HANDS_RESUME, L"Resume Sara");
    AppendMenuW(m, MF_STRING, ID_HANDS_LOG, L"What Sara did on this computer");
    AppendMenuW(m, MF_STRING, ID_HANDS_OFF, L"Don't let Sara use this computer");
  }
  AppendMenuW(m, MF_SEPARATOR, 0, nullptr);
  // Phase 68: the saved servers (✓ the one in use); switching keeps every sign-in.
  HMENU saras = CreatePopupMenu();
  auto list = profiles();
  for (size_t i = 0; i < list.size() && i < 50; i++)
    AppendMenuW(saras, MF_STRING | (list[i].id == g_profile ? MF_CHECKED : 0), ID_SERVER0 + i, (serverLabel(list[i]) + saracounts::menuCount(unreadOf(list[i].id))).c_str());
  if (!list.empty()) AppendMenuW(saras, MF_SEPARATOR, 0, nullptr);
  AppendMenuW(saras, MF_STRING, ID_CHANGE, L"Add a " BRAND_W L" server…");
  AppendMenuW(m, MF_POPUP, (UINT_PTR)saras, L"Your " BRAND_W L" servers");
  AppendMenuW(m, MF_SEPARATOR, 0, nullptr);
  AppendMenuW(m, MF_STRING | (startAtLogin() ? MF_CHECKED : 0), ID_LOGIN, L"Start with Windows");
  // Phase 75 stage 2: the quick-ask shortcut (a clash with another app is marked).
  HMENU keys = CreatePopupMenu();
  std::wstring cur = shortcutId();
  for (size_t i = 0; i < std::size(kShortcuts); i++) {
    bool on = cur == kShortcuts[i].id;
    std::wstring label = std::wstring(kShortcuts[i].label) + (on && g_shortcutTaken ? L"  (used by another app)" : L"");
    AppendMenuW(keys, MF_STRING | (on ? MF_CHECKED : 0), ID_SHORTCUT0 + i, label.c_str());
  }
  AppendMenuW(keys, MF_SEPARATOR, 0, nullptr);
  AppendMenuW(keys, MF_STRING | (cur == L"off" ? MF_CHECKED : 0), ID_SHORTCUT_OFF, L"Off");
  AppendMenuW(m, MF_POPUP, (UINT_PTR)keys, L"Quick ask shortcut");
  // Phase 75 stage 3: "Send to → Sara" in Explorer's right-click menu (made on the first start).
  AppendMenuW(m, MF_STRING | (sendToOn() ? MF_CHECKED : 0), ID_SENDTO, L"Send to Sara in Explorer");
  AppendMenuW(m, MF_STRING | needsServer, ID_HELP, L"Help");
  AppendMenuW(m, MF_SEPARATOR, 0, nullptr);
  AppendMenuW(m, MF_STRING, ID_QUIT, L"Quit " BRAND_W);
  SetMenuDefaultItem(m, ID_OPEN, FALSE);  // bold: what a click on the icon does
  POINT pt;
  GetCursorPos(&pt);
  SetForegroundWindow(g_wnd);
  themeMenus();
  refreshNow();  // fresh for the next time it opens
  TrackPopupMenu(m, TPM_RIGHTBUTTON, pt.x, pt.y, 0, g_wnd, nullptr);
  PostMessageW(g_wnd, WM_NULL, 0, 0);  // so the menu closes when you click elsewhere
  DestroyMenu(m);  // also destroys the submenus
}

// ---------- pages shown before the server is known or when it can't be reached ----------
// The app's own pages (welcome, add a Sara, can't reach): the new look's tokens (docs/design/
// NEW_LOOK.md, web/theme.css), Night or Day as the page last said, with a drag strip where the
// title bar would be. The same look as the Mac app's pages (desktop/mac/Sources/main.swift).
static const wchar_t* kPageStyle = LR"CSS(<meta name=viewport content='width=device-width'><style>
:root{--bg:#0f0d17;--panel:#17141f;--panel-2:#1e1a29;--text:#eee9f3;--muted:#a9a0b8;--accent:#f08aa5;--grad:linear-gradient(135deg,#e0607e,#9b6bff);--border:rgba(255,255,255,.08);--border-2:rgba(255,255,255,.16);--error:#ff6b7d;--on-accent:#160c14;--glow:0 0 0 1px rgba(224,96,126,.18),0 18px 50px rgba(155,107,255,.14);color-scheme:dark}
html.day{--bg:#faf7f5;--panel:#ffffff;--panel-2:#f6eff2;--text:#241c2b;--muted:#665d70;--accent:#b8436a;--border:rgba(36,28,43,.10);--border-2:rgba(36,28,43,.22);--error:#c0303a;--glow:0 12px 40px rgba(60,30,60,.10);color-scheme:light}
*{box-sizing:border-box}html,body{height:100%;margin:0}
body{background:var(--bg);color:var(--text);font:15px/1.5 Inter,'Segoe UI Variable Text','Segoe UI',system-ui,sans-serif;display:grid;place-items:center;padding:24px;-webkit-user-select:none;user-select:none}
body::before{content:'';position:fixed;left:0;right:0;top:0;height:var(--tb,0px);app-region:drag;-webkit-app-region:drag}
.c{width:100%;max-width:440px;background:var(--panel);border:1px solid var(--border);border-radius:14px;padding:30px 30px 26px;box-shadow:var(--glow)}
.logo{display:block;width:64px;height:64px;border-radius:50%;margin:0 0 18px;background:var(--panel-2);box-shadow:0 0 0 2px rgba(240,138,165,.35),0 0 24px rgba(155,107,255,.35)}
h1{font-size:22px;line-height:1.25;margin:0 0 8px;font-weight:600;letter-spacing:-.01em}
p{color:var(--muted);margin:0 0 12px}b{color:var(--text);font-weight:600}
label{display:block;font-weight:600;font-size:14px;margin:18px 0 6px}
input{width:100%;font:inherit;padding:10px 12px;border-radius:10px;border:1px solid var(--border-2);background:var(--panel-2);color:var(--text);-webkit-user-select:text;user-select:text}
input:focus{outline:2px solid var(--accent);outline-offset:-1px}
.row{display:flex;flex-wrap:wrap;gap:8px;margin-top:18px}
button{font:inherit;font-weight:600;padding:9px 18px;min-height:40px;border:0;border-radius:10px;background:var(--grad);color:var(--on-accent);cursor:pointer;transition:filter .15s ease-out}
button:hover{filter:brightness(1.08)}button:focus-visible{outline:2px solid var(--text);outline-offset:2px}
button.g{background:transparent;color:var(--text);border:1px solid var(--border-2);font-weight:500}button.g:hover{border-color:var(--accent);filter:none}
.e{color:var(--error);font-size:14px;margin:8px 0 0}.e:empty{display:none}
.small{font-size:13px}.sep{border-top:1px solid var(--border);margin:22px 0 0;padding-top:14px}.sep p{margin:0 0 8px}
@media (prefers-reduced-motion:reduce){button{transition:none}}
</style>)CSS";
/** <!doctype html><html …><head> with the style: Day or Night, and the drag strip's height. */
static std::wstring pageHead() {
  return std::wstring(L"<!doctype html><html class='") + (g_day ? L"day" : L"night") + L"' style='--tb:" + std::to_wstring(g_customFrame ? kTitlebarDip : 0) + L"px'><head>" + kPageStyle +
         L"<script>chrome.webview.postMessage({type:'shell',titlebar:true})</script></head>";
}
/** The product mark at the top of these pages (page-logo.h is made by scripts/brand-icons.py). */
static std::wstring logoHtml() { return std::wstring(L"<img class=logo alt='' src='") + kLogoDataUrl + L"'>"; }

static std::wstring htmlEscape(const std::wstring& s) {
  std::wstring o;
  for (wchar_t c : s) {
    if (c == L'&') o += L"&amp;";
    else if (c == L'<') o += L"&lt;";
    else if (c == L'>') o += L"&gt;";
    else if (c == L'\'') o += L"&#39;";
    else if (c == L'"') o += L"&quot;";
    else o += c;
  }
  return o;
}

static void showSetup(const std::wstring& error = L"", const std::wstring& typed = L"") {
  std::wstring port = localPort();
  // Phase 68: with a Sara already here, this page adds another one; Back returns to her.
  Profile here = g_profile.empty() ? Profile{} : loadProfile(g_profile);
  bool adding = !here.url.empty();
  std::wstring html = pageHead() + L"<body><div class=c>" + logoHtml() + L"<h1>" +
                      (adding ? L"Add a " BRAND_W L" server" : L"Connect to your " BRAND_W L" server") + L"</h1><p>" +
                      (adding ? L"Type the address of another " BRAND_W L" server. Your other servers stay signed in."
                              : L"Type the address you open " BRAND_W L" at in a web browser.") +
                      L"</p><label for=u>Address</label><input id=u autofocus spellcheck=false placeholder='sara.example.com' value='" +
                      htmlEscape(!typed.empty() ? typed : adding ? L"" : getPref(L"lastServer")) + L"'><p class=e id=e role=alert>" + htmlEscape(error) +
                      L"</p><div class=row><button id=b>Continue</button>" +
                      (adding ? L"<button class=g id=k>Back to " + htmlEscape(here.name) + L"</button>" : L"") +
                      L"</div><div class=sep><p class=small>Next you sign in with a code: on a device where you're signed in, open "
                      L"Settings → Connections → Devices and sign-in → <b>Add a phone or computer</b>.</p>" +
                      (port.empty() ? L"" : L"<button class=g id=l>Use the " BRAND_W L" server on this computer</button>") +
                      L"</div></div><script>const $=(i)=>document.getElementById(i);const k=$('k');if(k)k.onclick=()=>chrome.webview.postMessage({m:'retry'});"
                      L"const go=()=>chrome.webview.postMessage({m:'setServer',url:$('u').value});"
                      L"const l=$('l');if(l)l.onclick=()=>chrome.webview.postMessage({m:'useLocal'});"
                      // 2.18: no return value from the key handler (returning false cancelled every
                      // key but Enter, so nothing could be typed into the address).
                      L"$('b').onclick=go;$('u').onkeydown=e=>{if(e.key==='Enter')go();};</script></body></html>";
  if (g_web) g_web->NavigateToString(html.c_str());
}

/** The server is her own on this computer (installed together with this app). */
static bool serverIsLocal() {
  std::wstring port = localPort();
  return !port.empty() && (g_server == L"http://127.0.0.1:" + port || g_server == L"http://localhost:" + port);
}

static void showOffline() {
  std::wstring why = serverIsLocal()
      ? L"The server runs on this computer and may still be starting. If it doesn't answer in a minute, open a terminal and run <b>sara status</b> (and <b>sara logs</b>)."
      : L"Check your internet connection, that the address is right, and that " BRAND_W L" is running there. This page tries again by itself.";
  // Phase 68: the other saved Saras are one click away.
  std::wstring others;
  for (auto& p : profiles())
    if (p.id != g_profile) others += L"<button class=g data-id='" + htmlEscape(p.id) + L"'>" + htmlEscape(p.name) + L"</button>";
  std::wstring html = pageHead() + L"<body><div class=c>" + logoHtml() +
                      L"<h1>Can't reach your " BRAND_W L" server</h1><p><b>" + htmlEscape(g_server) + L"</b> isn't answering.</p><p>" + why +
                      L"</p><div class=row><button id=r>Try again</button><button class=g id=s>Add a server</button></div>" +
                      (others.empty() ? L"" : L"<div class=sep><p class=small>Your other servers</p><div class=row style='margin-top:0'>" + others + L"</div></div>") +
                      L"</div><script>document.getElementById('r').onclick=()=>chrome.webview.postMessage({m:'retry'});"
                      L"for(const b of document.querySelectorAll('[data-id]'))b.onclick=()=>chrome.webview.postMessage({m:'useServer',id:b.dataset.id});"
                      L"document.getElementById('s').onclick=()=>chrome.webview.postMessage({m:'changeServer'});setTimeout(()=>chrome.webview.postMessage({m:'retry'}),30000);</script></body></html>";
  if (g_web) g_web->NavigateToString(html.c_str());
}

/** Phase 68: "Add a Sara…" (tray menu, the page's ⇄ menu, the offline page): the address page.
 *  Nothing is signed out; the new server gets a WebView2 profile of its own. */
static void changeServerFromMenu() {
  showWindow();
  showSetup();
}

static void openServer(const std::wstring& path = L"/") {
  if (g_server.empty()) return showSetup();
  if (g_web) g_web->Navigate((g_server + path).c_str());
}

/** A conversation in the main window (quick ask's "Open in Sara", the tray's "Now" items). */
static void openConversation(const std::wstring& conv) {
  bool ok = !conv.empty() && conv.size() <= 64;
  for (wchar_t c : conv) ok = ok && (iswxdigit(c) || c == L'-');
  if (!ok || g_server.empty() || !g_web) return;
  LPWSTR src = nullptr;
  g_web->get_Source(&src);
  bool onServer = src && sameOrigin(src);
  CoTaskMemFree(src);
  // On her page the bridge opens it (location.hash = 'c=…'); elsewhere load it.
  if (onServer) g_web->PostWebMessageAsJson((L"{\"open\":\"" + conv + L"\"}").c_str());
  else openServer(L"/#c=" + conv);
}

/** Tray menu → Settings… / Help: opens that view of the web app (its #view= links). */
static void openView(const wchar_t* view) {
  showWindow();
  if (g_server.empty() || !g_web) return;
  LPWSTR src = nullptr;
  g_web->get_Source(&src);
  bool onServer = src && sameOrigin(src);
  CoTaskMemFree(src);
  // replaceState first: setting the hash it already has wouldn't open the view again.
  if (onServer) g_web->ExecuteScript((std::wstring(L"history.replaceState(null,'',location.pathname);location.hash='view=") + view + L"'").c_str(), nullptr);
  else openServer(std::wstring(L"/#view=") + view);
}

static void createController();
/** Phase 68: shows another saved server in its own WebView2 profile; every sign-in is kept. */
static void switchTo(const std::wstring& id, const std::wstring& path = L"/") {
  if (loadProfile(id).url.empty()) return;
  if (id == g_profile && g_web) {
    activate(id);
    return openServer(path);
  }
  activate(id);
  g_nextPath = path;
  hideQuickAsk();
  closeQuickAskWebView();  // its profile belongs to the old server
  if (g_controller) g_controller->Close();
  g_controller.Reset();
  g_web.Reset();
  createController();
}
/** Asks for a switch from the message loop (not from inside a WebView2 callback). */
static void postSwitch(const std::wstring& id, const std::wstring& path = L"/") {
  g_switchTo = id;
  g_switchPath = path;
  PostMessageW(g_wnd, WM_APP_SWITCH, 0, 0);
}

/** Removing the server in use: sign out on the server (from its own page), then clear its
 *  WebView2 profile, forget it and show the most recently used other one. */
static void removeActive() {
  g_removing = g_profile;
  SetTimer(g_wnd, kRemoveTimer, 5000, nullptr);  // offline: forget it here anyway
  if (g_web) g_web->ExecuteScript(L"fetch('/api/logout',{method:'POST',headers:{'content-type':'application/json'},body:'{}'}).catch(()=>{}).finally(()=>chrome.webview.postMessage({m:'loggedOut'}))", nullptr);
}
static void finishRemove() {
  KillTimer(g_wnd, kRemoveTimer);
  if (g_removing.empty()) return;
  std::wstring id = g_removing;
  auto done = [id]() {
    forgetProfile(id);
    logLine(L"forgot server " + id + L" (its sign-in was cleared)");
    g_removing.clear();
    PostMessageW(g_wnd, WM_APP_REMOVED, 0, 0);
  };
  ComPtr<ICoreWebView2_13> w13;
  ComPtr<ICoreWebView2Profile> profile;
  ComPtr<ICoreWebView2Profile2> p2;
  if (g_web && SUCCEEDED(g_web.As(&w13)) && SUCCEEDED(w13->get_Profile(&profile)) && SUCCEEDED(profile.As(&p2))) {
    g_web->NavigateToString((pageHead() + L"<body></body></html>").c_str());
    HRESULT hr = p2->ClearBrowsingDataAll(Callback<ICoreWebView2ClearBrowsingDataCompletedHandler>([done](HRESULT) -> HRESULT {
                    done();
                    return S_OK;
                  }).Get());
    if (SUCCEEDED(hr)) return;
  }
  done();
}
static void removeServer(const std::wstring& id) {
  if (loadProfile(id).url.empty() || !g_removing.empty()) return;
  if (id == g_profile) return removeActive();
  // Its sign-in is in its own profile: open it, then sign out there (see NavigationCompleted).
  g_removeAfterLoad = id;
  postSwitch(id);
}
/** After a removal: the most recently used other server, or the address page. */
static void afterRemove() {
  Profile best;
  for (auto& p : profiles())
    if (best.id.empty() || p.lastUsed > best.lastUsed) best = p;
  if (best.id.empty()) {
    g_profile.clear();
    g_server.clear();
    setPref(L"server", L"");
    setIni(L"servers", L"active", L"");
    return showSetup();
  }
  switchTo(best.id);
}

// ---------- the bridge (window.SaraDesktop in the page) ----------
static const wchar_t* kShim = LR"JS(
(() => {
  if (window.SaraDesktop || !window.chrome || !chrome.webview) return;
  let next = 1;
  const pending = new Map();
  chrome.webview.addEventListener('message', (e) => {
    const d = e.data || {};
    if (d.id && pending.has(d.id)) { const p = pending.get(d.id); pending.delete(d.id); d.error ? p.reject(new Error(d.error)) : p.resolve(d.result); }
    if (d.open) location.hash = 'c=' + d.open;
    // The app's own update status changed (the page's banner listens).
    if (d.appUpdate) window.dispatchEvent(new CustomEvent('sara-app-update', { detail: d.appUpdate }));
    // Phase 75 stage 3: files from Explorer's Send To / Sara.exe <files>: into the message box as
    // attachments (never sent by themselves). The page's own hook when it has one, else its attach
    // button's file input, so the page's own rules (types, sizes, how many) apply as for a drop.
    if (d.attach) attach(e.additionalObjects ? [...e.additionalObjects] : []);
    // S2: the finished meeting recording (Record this computer): the Meetings page sends it in parts.
    if (d.meetingFile) meetingFile(e.additionalObjects ? [...e.additionalObjects] : []);
  });
  const meetingFile = async (handles) => {
    const h = handles[0];
    let file = null;
    try { file = h && typeof h.getFile === 'function' ? await h.getFile() : h; } catch (err) { file = null; }
    if (file) window.dispatchEvent(new CustomEvent('sara-meeting-file', { detail: { file } }));
  };
  const attach = async (handles) => {
    const files = [];
    for (const h of handles) {
      try { files.push(h && typeof h.getFile === 'function' ? await h.getFile() : h); } catch (err) { /* gone meanwhile */ }
    }
    let ok = false;
    try {
      if (files.length && typeof window.saraDesktopAttach === 'function') ok = (await window.saraDesktopAttach(files)) !== false;
      else {
        const input = document.getElementById('attach-file');
        if (files.length && input && !document.body.classList.contains('demo')) {
          const dt = new DataTransfer();
          for (const f of files) dt.items.add(f);
          input.files = dt.files;
          input.dispatchEvent(new Event('change', { bubbles: true }));
          ok = true;
        }
      }
    } catch (err) { ok = false; }
    post({ m: 'attached', ok, n: files.length });
  };
  const post = (o) => chrome.webview.postMessage(o);
  window.SaraDesktop = {
    platform: 'windows',
    meetingRec: true,
    call(m, a = {}) { return new Promise((resolve, reject) => { const id = next++; pending.set(id, { resolve, reject }); post({ id, m, ...a }); }); },
    notify(title, body, conv) { post({ m: 'notify', title: String(title || ''), body: String(body || ''), conv: String(conv || '') }); },
    attention(kind) { post({ m: 'attention', kind: String(kind || '') }); },
  };
})();
)JS";

static void reply(const std::wstring& id, const std::wstring& resultJson, const std::wstring& error) {
  if (id.empty() || !g_web) return;
  g_loopWatch.step(L"reply");  // LAGFIX: a slow answer to the page says whether the reply itself waited
  std::wstring msg = L"{\"id\":" + id + (error.empty() ? L",\"result\":" + resultJson : L",\"error\":\"" + jsonEscape(error) + L"\"") + L"}";
  g_web->PostWebMessageAsJson(msg.c_str());
}

// ---------- Phase 75 stage 3: files from Explorer (Send To → Sara, Sara.exe <files>) ----------
// The files go to the page as read-only file handles (WebView2 PostWebMessageAsJsonWithAdditionalObjects);
// the bridge script above puts them into the message box. Nothing is uploaded or sent here: the page
// uploads them with its own routes and rules when the owner presses Send.
static std::vector<std::wstring> g_pendingFiles;
static bool g_filesInFlight = false;
/** Only files (not folders) that exist, at most kMaxFiles. */
static std::vector<std::wstring> realFiles(const std::vector<std::wstring>& in) {
  std::vector<std::wstring> out;
  for (auto& f : in) {
    if (out.size() >= kMaxFiles) break;
    if (f.empty() || f.size() > 4096) continue;
    DWORD at = GetFileAttributesW(f.c_str());
    if (at == INVALID_FILE_ATTRIBUTES || (at & FILE_ATTRIBUTE_DIRECTORY)) continue;
    wchar_t full[4096];
    DWORD n = GetFullPathNameW(f.c_str(), 4096, full, nullptr);
    if (n > 0 && n < 4096) out.push_back(full);
  }
  return out;
}
/** Hands the waiting files to her page (once it's her page, signed in). */
static void deliverFiles() {
  if (g_pendingFiles.empty() || g_filesInFlight || !g_web || !g_env) return;
  LPWSTR src = nullptr;
  g_web->get_Source(&src);
  bool onServer = src && sameOrigin(src) && wcsstr(src, L"/pair") == nullptr;
  CoTaskMemFree(src);
  if (!onServer) return;  // the address page, can't reach, the sign-in: they wait
  ComPtr<ICoreWebView2Environment14> e14;
  ComPtr<ICoreWebView2_23> w23;
  if (FAILED(g_env.As(&e14)) || FAILED(g_web.As(&w23))) {
    g_pendingFiles.clear();
    notifyPlain(L"Drag the files into Sara's window", L"This version of Microsoft Edge WebView2 can't hand files to Sara this way. Drag them into her window instead.");
    return;
  }
  std::vector<ComPtr<ICoreWebView2FileSystemHandle>> handles;
  std::vector<IUnknown*> raw;
  for (auto& f : g_pendingFiles) {
    ComPtr<ICoreWebView2FileSystemHandle> h;
    if (SUCCEEDED(e14->CreateWebFileSystemFileHandle(f.c_str(), COREWEBVIEW2_FILE_SYSTEM_HANDLE_PERMISSION_READ_ONLY, &h)) && h) {
      raw.push_back(h.Get());
      handles.push_back(h);
    }
  }
  g_pendingFiles.clear();
  ComPtr<ICoreWebView2ObjectCollection> list;
  if (raw.empty() || FAILED(e14->CreateObjectCollection((UINT32)raw.size(), raw.data(), &list)) || FAILED(w23->PostWebMessageAsJsonWithAdditionalObjects(L"{\"attach\":true}", list.Get()))) {
    logLine(L"files: couldn't hand them to the page");
    return;
  }
  g_filesInFlight = true;
  logLine(L"files: " + std::to_wstring(raw.size()) + L" handed to the page");
}
/** The page took them (or had no message box: not signed in yet, the demo). */
static void filesAttached(bool ok) {
  g_filesInFlight = false;
  if (!ok) notifyPlain(L"Sara couldn't take the files yet", L"Sign in to her in the window first (and not on the demo), then send them again.");
}
/** Files from a second start or the command line: shown in the window, attached when her page is there. */
static void takeFiles(const std::vector<std::wstring>& paths) {
  auto files = realFiles(sarasave::expandFolders(paths, kMaxFiles));
  if (files.empty()) return;
  for (auto& f : files)
    if (g_pendingFiles.size() < kMaxFiles) g_pendingFiles.push_back(f);
  showWindow();
  deliverFiles();
}

// ---------- the app updates itself (src/app-update.cpp, docs/desktop.md → How the app updates) ----------
// The app-only install (Sara-Setup /MODE=remote) updates itself from the signed update notice; with
// Sara's server on this computer the server's own update brings the app (Settings → Updates).
static std::wstring g_updateTold;  // what the last balloon was about (one per version or problem)
static DWORD testNumber(const wchar_t* name, DWORD def) {
#ifdef SARA_TEST_HOOKS
  wchar_t b[32];
  if (GetEnvironmentVariableW(name, b, 32) > 0) return (DWORD)_wtoi(b);
#else
  (void)name;
#endif
  return def;
}
// ---------- HANKFIX: one Sara in Settings → Apps (src/install-scope.ts is the same logic for the server) ----------
// Setup's AppIds: the release and the update test build (a test install never touches the real one).
static const wchar_t* kSetupIds[] = {L"{6F0B2C1E-7A51-4C8B-9E2D-3B5A0C9D4E17}_is1", L"{8C1D7E52-3F0A-4B6E-9D21-5A7B3C9E0F64}_is1"};
static const wchar_t* kUninstallRoot = L"Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\";
static std::wstring regText(HKEY root, const std::wstring& key, const wchar_t* name) {
  wchar_t v[2048] = L"";
  DWORD n = sizeof(v);
  if (RegGetValueW(root, key.c_str(), name, RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ, nullptr, v, &n) != ERROR_SUCCESS) return L"";
  return v;
}
static std::wstring normDir(std::wstring p) {
  while (!p.empty() && (p.back() == L'\\' || p.back() == L'/')) p.pop_back();
  for (auto& c : p) c = (wchar_t)towlower(c == L'/' ? L'\\' : c);
  return p;
}
/** Sara-Setup.exe installed Sara on this computer (for this user or for all users). */
static bool setupInstalled() {
  for (auto id : kSetupIds)
    for (HKEY root : {HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE})
      if (!regText(root, std::wstring(kUninstallRoot) + id, L"InstallLocation").empty()) return true;
  return false;
}
/** On start: Sara listed twice (Setup for all users and for this user, or the old self-installed
 *  SaraDesktop entry next to Setup's) loses the copy that isn't running, silently and keeping her
 *  data (/KEEPDATA). An all-users copy needs an administrator: the person is told once, in one line. */
static void removeDuplicateInstalls() {
  const std::wstring here = normDir(exeDir());
  std::wstring said;
  for (auto id : kSetupIds) {
    const std::wstring key = std::wstring(kUninstallRoot) + id;
    struct E { HKEY root; std::wstring loc, unins, ver; };
    std::vector<E> list;
    for (HKEY root : {HKEY_LOCAL_MACHINE, HKEY_CURRENT_USER}) {
      std::wstring loc = regText(root, key, L"InstallLocation");
      if (!loc.empty()) list.push_back({root, loc, regText(root, key, L"UninstallString"), regText(root, key, L"DisplayVersion")});
    }
    bool live = false;
    for (auto& e : list) live = live || normDir(e.loc) == here;
    if (!live) continue;  // this copy isn't one of this AppId's installs (a portable copy, the other build)
    for (auto& e : list) {
      if (normDir(e.loc) == here) continue;
      if (e.root == HKEY_LOCAL_MACHINE) {
        if (getPref(L"duplicateTold") == normDir(e.loc)) continue;
        setPref(L"duplicateTold", normDir(e.loc));
        said = L"An older copy of " BRAND_W L" for all users (" + e.ver + L") is still in Settings \u2192 Apps. Remove it there as an administrator; your data stays.";
        logLine(L"duplicate install (all users) at " + e.loc + L": told the person");
        continue;
      }
      std::wstring unins = e.unins;
      if (unins.size() > 1 && unins.front() == L'"') unins = unins.substr(1, unins.find(L'"', 1) - 1);
      if (unins.empty() || !fileExists(unins)) continue;
      std::wstring args = L"/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /KEEPDATA";
      ShellExecuteW(nullptr, L"open", unins.c_str(), args.c_str(), nullptr, SW_HIDE);
      said = BRAND_W L" was listed twice in Settings \u2192 Apps; the older copy (" + e.ver + L") is being removed. Your data stays.";
      logLine(L"duplicate install (this user) at " + e.loc + L": removing it");
    }
    // The old self-installed entry (release only): Setup owns Sara now.
    if (id != kSetupIds[0]) continue;
    const std::wstring sd = std::wstring(kUninstallRoot) + L"SaraDesktop";
    std::wstring loc = regText(HKEY_CURRENT_USER, sd, L"InstallLocation");
    if (loc.empty()) continue;
    bool owned = normDir(loc) == here;
    for (auto& e : list) owned = owned || normDir(e.loc) == normDir(loc);
    if (!owned) DeleteFileW((loc + L"\\Sara.exe").c_str());
    RegDeleteTreeW(HKEY_CURRENT_USER, sd.c_str());
    logLine(L"removed the old SaraDesktop entry (" + loc + L")");
    if (said.empty()) said = BRAND_W L" was listed twice in Settings \u2192 Apps; the older entry is removed. Your data stays.";
  }
  if (!said.empty()) notifyPlain(BRAND_W L" is listed once again", said);
}

static void initUpdates() {
  saraupdate::Options o;
  o.version = kVersion;
  o.dataDir = dataDir();
  o.iniPath = iniPath();
  o.exePath = exePath();
  o.how = updateHow();
  o.wnd = g_wnd;
  o.msg = WM_APP_UPDATE;
  o.log = [](const std::wstring& l) { logLine(l); };
#ifdef SARA_TEST_HOOKS
  // Test builds only: a local notice signed with a test key (release builds always use the release key).
  wchar_t b[2048];
  if (GetEnvironmentVariableW(L"SARA_UPDATE_NOTICE_URL", b, 2048) > 0) o.noticeUrl = toUtf8(b);
  if (GetEnvironmentVariableW(L"SARA_UPDATE_ASSET_BASE", b, 2048) > 0) o.assetBase = toUtf8(b);
  if (GetEnvironmentVariableW(L"SARA_UPDATE_KEY", b, 2048) > 0) o.keys = {{"test", toUtf8(b)}};
#endif
  saraupdate::init(o);
  removeDuplicateInstalls();  // HANKFIX: a copy that isn't one of Setup's installs changes nothing
  bool ok = false;
  std::wstring result = saraupdate::takeResult(ok);
  if (!result.empty()) {
    logLine(L"app update: " + result);
    g_pendingConv.clear();
    notifyPlain(ok ? BRAND_W L" app updated" : L"The app update didn't install", result);
  }
  SetTimer(g_wnd, kUpdateTimer, testNumber(L"SARA_UPDATE_TICK_MS", 60000), nullptr);
}
/** Nobody is using the app or the computer (and Sara isn't using it either). */
static bool quietMoment() {
  if (IsWindowVisible(g_wnd) && !IsIconic(g_wnd)) return false;
  if (g_qa && IsWindowVisible(g_qa)) return false;
  LASTINPUTINFO li{sizeof(li)};
  if (!GetLastInputInfo(&li)) return false;
  return (GetTickCount() - li.dwTime) / 1000 >= testNumber(L"SARA_UPDATE_QUIET_SECONDS", 20 * 60);
}
/** Hands over to the watcher and quits (it starts the app again). Never while computer use is active. */
static bool installUpdate(bool relaunch) {
  if (sarahands::busy()) return false;
  bool hidden = !IsWindowVisible(g_wnd) || IsIconic(g_wnd);
  std::wstring why = saraupdate::install(relaunch, hidden);
  if (!why.empty()) {
    g_pendingConv.clear();
    notifyPlain(L"The app update didn't start", why);
    return false;
  }
  g_quitting = true;
  PostMessageW(g_wnd, WM_CLOSE, 0, 0);
  return true;
}
static void updateTick() {
  saraupdate::check(false);
  if (!saraupdate::ready() || sarahands::busy()) return;
  if (saraupdate::wantsInstall()) installUpdate(true);
  else if (saraupdate::mayInstallByItself() && quietMoment()) installUpdate(true);
}
static void onUpdateChanged() {
  auto st = saraupdate::status();
  if (g_web) g_web->PostWebMessageAsJson((L"{\"appUpdate\":" + saraupdate::statusJson() + L"}").c_str());
  if (st.state == saraupdate::State::Ready && saraupdate::wantsInstall()) return updateTick();
  // One balloon per version when it waits for the person (by itself off, or a security fix), and per problem.
  std::wstring about;
  if (st.state == saraupdate::State::Ready && (!saraupdate::autoOn() || st.security)) about = L"ready:" + st.latest;
  if (st.state == saraupdate::State::Failed) about = L"failed:" + st.message;
  if (about.empty() || about == g_updateTold) return;
  g_updateTold = about;
  g_pendingConv.clear();
  if (st.state == saraupdate::State::Ready) notifyPlain(BRAND_W L" app " + st.latest + L" is ready", L"Update now from the " BRAND_W L" icon next to the clock, or in the " BRAND_W L" window.");
  else notifyPlain(L"App update", st.message);
}
/** Update now (the tray menu, the page's banner, the server's Update it). */
static void updateNow(bool fromServer) {
  auto st = saraupdate::status();
  if (updateHow() == L"server" && st.state == saraupdate::State::Available) return openView(L"settings");
  if (updateHow() == L"manual") {
    ShellExecuteW(nullptr, L"open", saraupdate::kDownloadPage, nullptr, nullptr, SW_SHOWNORMAL);
    return;
  }
  if (st.state == saraupdate::State::Ready && !sarahands::busy()) {
    installUpdate(true);
    return;
  }
  saraupdate::wantInstall(fromServer);
  if (sarahands::busy()) {
    g_pendingConv.clear();
    notifyPlain(L"The app updates when Sara is done", L"Sara is using this computer right now. The update installs when she has finished.");
  }
}
static void onAppUpdateCall(const std::wstring& id, std::map<std::wstring, std::wstring>& m) {
  const std::wstring& what = m[L"do"];
  if (what == L"check") saraupdate::check(true);
  else if (what == L"install") {
    reply(id, saraupdate::statusJson());
    return updateNow(m[L"from"] == L"server");
  } else if (what == L"later") saraupdate::later();
  else if (what == L"server") saraupdate::serverVersion(toUtf8(m[L"version"]));
  else if (what == L"auto") saraupdate::setAuto(m[L"value"] == L"true");
  else if (what != L"status") return reply(id, L"null", L"Unknown update request");
  reply(id, saraupdate::statusJson());
}

static std::wstring prefsJson() {
  return std::wstring(L"{\"platform\":\"windows\",\"version\":\"") + kVersion + L"\",\"startAtLogin\":" + (startAtLogin() ? L"true" : L"false") +
         L",\"keepRunning\":" + (prefOn(L"keepRunning", true) ? L"true" : L"false") + L",\"notifications\":" + (prefOn(L"notifications", true) ? L"true" : L"false") +
         L",\"server\":\"" + jsonEscape(g_server) + L"\",\"theme\":\"" + g_themePref + L"\",\"titlebar\":" + std::to_wstring(g_customFrame ? kTitlebarDip : 0) +
         // Phase 75 stage 2: the quick-ask shortcut, the choices, and whether another app has it.
         L",\"quickAskShortcut\":\"" + shortcutId() + L"\",\"quickAskShortcutLabel\":\"" + shortcutLabel() + L"\",\"quickAskShortcutFree\":" + (g_shortcutTaken ? L"false" : L"true") +
         L",\"quickAskShortcuts\":" + shortcutsJson() + L",\"sendTo\":" + (sendToOn() ? L"true" : L"false") + L",\"toasts\":" + (g_toastOk ? L"true" : L"false") + handsPrefsJson() +
         L",\"computer\":\"" + jsonEscape(computerName()) + L"\",\"os\":\"" + jsonEscape(osLabel()) + L"\",\"frame\":\"" + jsonEscape(frameReport()) + L"\",\"appUpdate\":" + saraupdate::statusJson() + sarasave::prefsJson() + screenPrefsJson() + L"}";
}


// ---------- S2: Record this computer (docs/MEETINGS.md) ----------
// The owner's Meetings page starts and stops it after its consent notice. The finished WAV (mic left,
// computer sound right) goes back to the page as a read-only file handle; the page sends it to her
// server in parts and then asks us to delete it. Leftovers are swept after a week.
static std::wstring g_lastRecording;
static std::wstring meetingsFolder() { return dataDir() + L"\\meetings"; }
static void meetingRec(const std::wstring& id, const std::wstring& op) {
  if (op == L"status") return reply(id, L"{\"recording\":" + std::wstring(sararec::recording() ? L"true" : L"false") + L",\"seconds\":" + std::to_wstring((long long)sararec::seconds()) + L",\"loopback\":" + (sararec::loopback() ? L"true" : L"false") + L"}");
  if (op == L"start") {
    sararec::sweep(meetingsFolder());
    std::wstring why;
    if (!sararec::start(meetingsFolder(), why)) return reply(id, L"", why);
    logLine(std::wstring(L"meeting: recording started") + (sararec::loopback() ? L" (mic + computer sound)" : L" (mic only)"));
    return reply(id, L"{\"loopback\":" + std::wstring(sararec::loopback() ? L"true" : L"false") + L"}");
  }
  if (op == L"stop") {
    std::wstring path = sararec::stop();
    if (path.empty()) return reply(id, L"", L"Nothing is being recorded.");
    g_lastRecording = path;
    logLine(L"meeting: recording stopped");
    ComPtr<ICoreWebView2Environment14> e14;
    ComPtr<ICoreWebView2_23> w23;
    ComPtr<ICoreWebView2FileSystemHandle> h;
    ComPtr<ICoreWebView2ObjectCollection> list;
    IUnknown* raw = nullptr;
    if (!g_env || !g_web || FAILED(g_env.As(&e14)) || FAILED(g_web.As(&w23)) || FAILED(e14->CreateWebFileSystemFileHandle(path.c_str(), COREWEBVIEW2_FILE_SYSTEM_HANDLE_PERMISSION_READ_ONLY, &h)) || !h)
      return reply(id, L"", L"This version of Microsoft Edge WebView2 can't hand the recording to Sara. It is saved in " + meetingsFolder() + L".");
    raw = h.Get();
    reply(id, L"{\"seconds\":" + std::to_wstring((long long)sararec::seconds()) + L"}");
    if (FAILED(e14->CreateObjectCollection(1, &raw, &list)) || FAILED(w23->PostWebMessageAsJsonWithAdditionalObjects(L"{\"meetingFile\":true}", list.Get()))) logLine(L"meeting: couldn't hand the recording to the page");
    return;
  }
  if (op == L"discard") {
    if (!g_lastRecording.empty()) sararec::discard(meetingsFolder(), g_lastRecording);
    g_lastRecording.clear();
    return reply(id, L"true");
  }
  reply(id, L"", L"unknown");
}

static void onMessage(const std::wstring& json, const std::wstring& source) {
  auto m = parseFlatJson(json);
  const std::wstring& kind = m[L"m"];
  g_loopWatch.stage(L"page: " + (kind.empty() ? m[L"type"] : kind));
  const std::wstring id = m[L"id"];
  bool fromServer = sameOrigin(source);
  // The local setup/offline pages may only set the server, retry or change server.
  if (kind == L"setServer") {
    std::wstring o = originOf(m[L"url"]);
    if (o.empty()) return showSetup(L"That doesn't look like a web address. Try something like sara.example.com.", m[L"url"]);
    setPref(L"lastServer", o);
    // Phase 68: a saved server again, or a new one next to the others (nobody is signed out).
    return postSwitch(profileFor(o), L"/pair");
  }
  // Phase 75: the page draws its header in the title strip (any page: it only moves the web view up).
  if (m[L"type"] == L"shell" || kind == L"shell") {
    if (m[L"titlebar"] == L"true") g_pageTitleSaid++;
    setPageTitle(m[L"titlebar"] == L"true", pageOrigin(source));
    return reply(id, L"true");
  }
  if (kind == L"retry") return openServer();
  if (kind == L"changeServer") return changeServerFromMenu();
  if (kind == L"useServer" && !fromServer) return postSwitch(m[L"id"]);
  if (kind == L"useLocal") {
    std::wstring port = localPort();
    if (port.empty()) return showSetup();
    std::wstring o = L"http://127.0.0.1:" + port;
    setPref(L"lastServer", o);
    return postSwitch(profileFor(o));
  }
  if (!fromServer) return;  // everything else only from the owner's own server
  // Phase 126: Settings → Hey Sara (this device's switch, the pack, the microphone).
  if (kind == L"wake") return onWakeCall(id, m);
  // Phase 75: the page's theme (Night / Day / follow the system): the title bar, Mica and the
  // background before the next page paints follow it. {type:'theme', theme} or SaraDesktop.call('theme', {theme}).
  if (m[L"type"] == L"theme" || kind == L"theme") {
    // Fred fix A: every theme message says again whether the page draws the title strip, so a
    // 'shell' message that was missed (a page restored from the back/forward cache, a page that
    // loaded before the app listened) never leaves the app's own strip above the page.
    if (m[L"titlebar"] == L"true") {
      g_pageTitleSaid++;
      setPageTitle(true, pageOrigin(source));
    }
    setTheme(m[L"theme"], m[L"shown"]);
    // wintop: the colour of the page's top edge (its palette's), for the frame above it.
    setFrameColor(m[L"frame"]);
    if (!m[L"backdrop"].empty()) setBackdrop(m[L"backdrop"]);
    return reply(id, L"true");
  }
  // {type:'backdrop', backdrop:'mica'|'solid'}: 'mica' once the page's background is see-through.
  if (m[L"type"] == L"backdrop" || kind == L"backdrop") {
    setBackdrop(m[L"backdrop"]);
    return reply(id, g_mica ? L"\"mica\"" : L"\"solid\"");
  }
  if (kind == L"getPrefs") return reply(id, prefsJson());
  // U2.8: the sidebar pill's count (0 with the Messages popup off) for the taskbar button.
  if (kind == L"badge") {
    int n = _wtoi(m[L"n"].c_str());
    if (!g_profile.empty()) g_unread[g_profile] = n < 0 ? 0 : n;
    applyBadge();
    return reply(id, L"true");
  }
  // The app's own updates (status, check, Update now / Later, by itself; the server's version and Update it).
  if (kind == L"appUpdate") return onAppUpdateCall(id, m);
  if (kind.rfind(L"save", 0) == 0) return sarasave::onCall(kind, id, m);  // Save to my PC (save-files.cpp)
  // Phase 68: the page's ⇄ menu. Names and hosts only: no sign-in ever goes to a page.
  if (kind == L"servers") {
#ifdef SARA_TEST_HOOKS
    // LAGFIX (test builds): where a slow answer spends its time (reading the profiles, or the reply).
    ULONGLONG t0 = GetTickCount64();
    std::wstring list = serversJson();
    ULONGLONG t1 = GetTickCount64();
    reply(id, list);
    ULONGLONG t2 = GetTickCount64();
    if (t2 - t0 >= 100) logLine(L"timing servers: json " + std::to_wstring(t1 - t0) + L" ms, reply " + std::to_wstring(t2 - t1) + L" ms");
    return;
#else
    return reply(id, serversJson());
#endif
  }
  if (kind == L"useServer") {
    reply(id, L"true");
    return postSwitch(m[L"id"]);
  }
  if (kind == L"addServer") {
    reply(id, L"true");
    return showSetup();
  }
  if (kind == L"removeServer") {
    reply(id, L"true");
    return removeServer(m[L"id"]);
  }
  if (kind == L"renameServer" || kind == L"serverName") {
    bool byUser = kind == L"renameServer";
    Profile p = loadProfile(byUser ? m[L"id"] : g_profile);
    std::wstring name = m[L"name"];
    if (!p.url.empty() && !name.empty() && (byUser || !p.named)) {
      p.name = uniqueName(name, p.url, p.id);
      if (byUser) p.named = true;
      saveProfile(p);
      if (p.id == g_profile) activate(p.id);
    }
    return reply(id, serversJson());
  }
  if (kind == L"loggedOut") return finishRemove();
  // Phase 75 stage 2: the page can open the quick-ask window (e.g. to try the shortcut's window).
  if (kind == L"quickAsk") {
    reply(id, L"true");
    return showQuickAsk();
  }
  if (kind == L"setPref") {
    const std::wstring& key = m[L"key"];
    bool on = m[L"value"] == L"true";
    if (key == L"quickAskShortcut") {
      if (!setShortcut(m[L"value"])) return reply(id, L"null", L"Unknown shortcut");
    } else if (key == L"startAtLogin") setStartAtLogin(on);
    else if (key == L"sendTo") setSendTo(on);  // Phase 75 stage 3: "Send to → Sara" in Explorer
    else if (key == L"keepRunning" || key == L"notifications") setPref(key.c_str(), on ? L"1" : L"0");
    else if (key == L"appUpdateAuto") saraupdate::setAuto(on);  // "Update the app by itself"
    else if (key == L"handsLocalOnly") {
      // Phase 87: "Screenshots only to models on this computer" (the server hears it at once).
      setIni(handsSection(), L"handsLocalOnly", on ? L"1" : L"0");
      sarahands::setLocalOnly(on);
    }
    else if (key == L"handsDesktop") {
      // Phase 92: "The whole screen" (desktop look; the page showed its explainer first).
      setIni(handsSection(), L"handsDesktop", on ? L"1" : L"0");
      sarahands::setDesktop(on);
    }
    else if (key == L"handsFiles") {
      // 3.4.x: "Files" (read Desktop, Documents and Downloads; the page showed its explainer first).
      setIni(handsSection(), L"handsFiles", on ? L"1" : L"0");
      sarahands::setFiles(on);
    }
    else if (key == L"handsFilesScope") {
      // 3.5.x: "Which folders" (read only in every case; the page showed its explainer).
      std::wstring value = m[L"value"];
      if (value != L"three" && value != L"picked" && value != L"home" && value != L"drives") return reply(id, L"null", L"Invalid folder choice");
      if ((value == L"home" || value == L"drives") && MessageBoxW(g_wnd, value == L"drives" ? L"Sara may list and read files on all of this computer's drives (read only: she never changes, moves or deletes anything). System folders, other people's folders, hidden files and places that hold keys or passwords stay out. Allow this on this computer?" : L"Sara may list and read files anywhere in your user folder (read only: she never changes, moves or deletes anything). AppData, hidden folders and places that hold keys or passwords stay out. Allow this on this computer?", L"Files: which folders", MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON2) != IDYES)
        return reply(id, L"null", L"Cancelled");
      setIni(handsSection(), L"handsFilesScope", value);
      filesRootsSync();
    }
    else if (key == L"handsRun" || key == L"handsRunReadOnly") {
      // 3.5 (PC tools): "Let her run commands on this computer" and "Simple read-only commands without asking" (both off by default).
      setIni(handsSection(), key.c_str(), on ? L"1" : L"0");
      runSync();
    }
    else if (key == L"handsRunLevel") {
      std::wstring value = m[L"value"];
      if (value != L"ask" && value != L"task" && value != L"always") return reply(id, L"null", L"Invalid command approval level");
      if (value == L"always" && MessageBoxW(g_wnd, L"Sara may run commands on this computer without approval cards. Commands that delete, change settings or download and run things still ask. Nothing runs as administrator. Stop always works. Allow this on this computer?", L"Commands: Always allowed", MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON2) != IDYES) return reply(id, L"null", L"Not allowed on this computer");
      setIni(handsSection(), L"handsRunLevel", value);
      runSync();
    }
    else if (key == L"handsBlockExtra") {
      // Phase 92: "Also hide these windows" (one per line; kept on one ini line with \n escapes).
      std::wstring v = m[L"value"].substr(0, 2000);
      setIni(handsSection(), L"handsBlockExtra", escapeLines(v));
      sarahands::setBlockExtra(toUtf8(v));
    }
    else if (key == L"loginsVerify") {
      // Phase 90: Windows Hello before Sara uses a saved login (off by default).
      setIni(handsSection(), L"loginsVerify", on ? L"1" : L"0");
      sarahands::setLoginsVerify(on);
    }
    else if (key == L"pmRelockMinutes") {
      // Phase 91: lock the password managers again after this many idle minutes.
      int n = _wtoi(m[L"value"].c_str());
      if (n != 5 && n != 15 && n != 30 && n != 60) return reply(id, L"null", L"5, 15, 30 or 60 minutes.");
      setIni(handsSection(), L"pmRelockMinutes", std::to_wstring(n));
      sarahands::setRelockMinutes(n);
    }
    else if (key == L"handsTakeover") {
      // Phase 88: "When you move the mouse": pause Sara (default) or let her keep control.
      bool keepIt = m[L"value"] == L"keep";
      setIni(handsSection(), L"handsTakeover", keepIt ? L"keep" : L"pause");
      sarahands::setTakeover(keepIt);
    }
    else if (key == L"handsDesktopLevel") {
      std::wstring value = m[L"value"];
      if (value != L"ask" && value != L"task" && value != L"always") return reply(id, L"null", L"Invalid desktop approval level");
      if (value == L"always" && MessageBoxW(g_wnd, L"Sara may act on desktop apps without approval cards. Payments and account changes still ask. Protected windows and password fields stay refused. Stop always works. Allow this on this computer?", L"Desktop actions: Always allowed", MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON2) != IDYES) return reply(id, L"null", L"Not allowed on this computer");
      setIni(handsSection(), L"handsDesktopLevel", value);
      sarahands::setDesktopLevel(value == L"ask" ? 0 : value == L"always" ? 2 : 1);
    }
    else if (key == L"screenCompanion") {
      // V4.5: "Offer help when an error shows" (off by default; local only).
      setPref(L"screenCompanion", on ? L"1" : L"0");
      screenSync();
    }
    else if (key == L"screenPause") {
      // V4.5: pause for 60 minutes, or 0 = resume.
      int n = _wtoi(m[L"value"].c_str());
      if (n != 0 && n != 60) return reply(id, L"null", L"0 or 60 minutes.");
      g_watch.pause(n * 60000LL, nowMs());
    }
    else if (key == L"handsWalkAway") {
      setIni(handsSection(), L"handsWalkAway", on ? L"1" : L"0");
      sarahands::setWalkAway(on);
    }
    else return reply(id, L"null", L"Unknown setting");
    return reply(id, prefsJson());
  }
  // Phase 87: "Let Sara use this computer". The page made the hands token after the owner confirmed
  // it's them; it is kept here with DPAPI and never given back to any page.
  if (kind == L"handsPair") {
    std::string token = toUtf8(m[L"token"]);
    if (token.rfind("sara_hands.", 0) != 0 || token.size() > 300) return reply(id, L"null", L"That isn't a hands token.");
    std::wstring sealed = sarahands::protect(token);
    SecureZeroMemory(token.data(), token.size());
    if (sealed.empty()) return reply(id, L"null", L"Windows couldn't keep the token safe.");
    setIni(handsSection(), L"handsToken", sealed);
    setIni(handsSection(), L"handsId", m[L"id"]);
    setIni(handsSection(), L"handsExpires", m[L"expiresAt"]);
    setIni(handsSection(), L"handsOn", L"1");
    handsSync();
    return reply(id, prefsJson());
  }
  // Try again (the Computer use page, after "Not connected: …"): connect now, or start again if stopped.
  if (kind == L"handsRetry") {
    if (sarahands::running()) sarahands::reconnectNow(false);
    else handsSync();
    return reply(id, prefsJson());
  }
  if (kind == L"handsOff") {
    handsOff();
    return reply(id, prefsJson());
  }
  // Phase 90: this server's saved logins on this computer (names, sites, dates; never a password).
  if (kind == L"loginsList") {
    if (g_server.empty()) return reply(id, L"{\"logins\":[]}");
    return reply(id, sarahands::loginsJson(g_server, loginsFile()));
  }
  if (kind == L"loginsRemove") {
    if (g_server.empty()) return reply(id, L"null", L"Not connected to a " BRAND_W L" server.");
    std::wstring err;
    int n = sarahands::forgetLogin(g_server, loginsFile(), toUtf8(m[L"name"]), m[L"all"] == L"true", err);
    if (!err.empty()) return reply(id, L"null", err);
    return reply(id, L"{\"removed\":" + std::to_wstring(n) + L"}");
  }
  // Phase 91: the password managers here (names and states). Turning one on shows this app's own warning
  // (the page can only ask: a server's page can never turn one on by itself); off locks it at once.
  if (kind == L"pmList") return reply(id, sarahands::managersJson());
  if (kind == L"pmSet") {
    const wchar_t* k = pmKey(m[L"manager"]);
    if (!k || g_server.empty()) return reply(id, L"null", L"Not a password manager " BRAND_W L" knows.");
    std::string mid = toUtf8(m[L"manager"]);
    bool on = m[L"on"] == L"true";
    if (on) {
      if (!sarahands::managerInstalled(mid)) return reply(id, L"null", L"That password manager isn't installed on this computer.");
      std::wstring name = mid == "bitwarden" ? L"Bitwarden" : mid == "1password" ? L"1Password" : L"KeePassXC";
      std::wstring text = sarahands::managerWarning(mid, pmRelockMinutes());
      if (MessageBoxW(g_wnd, text.c_str(), (std::wstring(testRun() ? L"TEST · " : L"") + L"Turn on " + name + L" for Sara?").c_str(), MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON2 | MB_TOPMOST) != IDYES) return reply(id, L"{\"cancelled\":true}");
      if (mid == "keepassxc" && getIni(handsSection(), L"pmKeepassDb").empty()) {
        std::wstring db = pickKeepassDb();
        if (db.empty()) return reply(id, L"{\"cancelled\":true}");
        setIni(handsSection(), L"pmKeepassDb", db);
        sarahands::setKeepassDb(db);
      }
    }
    setIni(handsSection(), k, on ? L"1" : L"0");
    sarahands::setManager(mid, on);
    return reply(id, sarahands::managersJson());
  }
  if (kind == L"pmKeepassDb") {
    std::wstring db = pickKeepassDb();
    if (db.empty()) return reply(id, L"{\"cancelled\":true}");
    setIni(handsSection(), L"pmKeepassDb", db);
    sarahands::setKeepassDb(db);
    return reply(id, sarahands::managersJson());
  }
  // 3.5.x: "Which folders" → "Any folder I pick": add one with the folder picker, or remove one (by its place in the list).
  if (kind == L"filesAddFolder") {
    std::wstring f = pickFilesFolder();
    if (f.empty()) return reply(id, L"{\"cancelled\":true}");
    std::string why;
    if (!sarafiles::pickable(f, why)) return reply(id, L"null", fromUtf8(why));
    auto list = filesFolders();
    for (auto& x : list) if (_wcsicmp(x.c_str(), f.c_str()) == 0) return reply(id, prefsJson());
    if (list.size() >= 20) return reply(id, L"null", L"At most 20 folders.");
    list.push_back(f);
    saveFilesFolders(list);
    filesRootsSync();
    return reply(id, prefsJson());
  }
  if (kind == L"filesRemoveFolder") {
    auto list = filesFolders();
    int i = _wtoi(m[L"index"].c_str());
    if (i >= 0 && i < (int)list.size()) list.erase(list.begin() + i);
    saveFilesFolders(list);
    filesRootsSync();
    return reply(id, prefsJson());
  }
  if (kind == L"handsStop") {
    sarahands::pressStop();
    return reply(id, L"true");
  }
  if (kind == L"testNotification") {
    g_pendingConv.clear();
    toastMessage(m[L"title"], m[L"body"], L"", toastTag(L"t", std::to_wstring(GetTickCount())), L"test");
    return reply(id, L"true");
  }
  if (kind == L"notify") return notifyFromPage(m[L"title"], m[L"body"], m[L"conv"]);
  if (kind == L"attached") return filesAttached(m[L"ok"] == L"true");
  if (kind == L"meetingRec") return meetingRec(id, m[L"op"]);
  if (kind == L"attention") {
    // A call: bring the window up (Windows may only flash the taskbar button if another app is busy).
    showWindow();
    FLASHWINFO f{sizeof(f), g_wnd, FLASHW_ALL | FLASHW_TIMERNOFG, 0, 0};
    FlashWindowEx(&f);
    return;
  }
}

/** Phase 68: the web view for the server in use, in that server's own WebView2 profile (s1: the
 *  default profile, the one used before 1.8; others: "sara-<id>"), so sign-ins stay apart. */
static void createController() {
  if (!g_env) return;
  auto done = Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>([](HRESULT r2, ICoreWebView2Controller* ctl) -> HRESULT {
          if (FAILED(r2) || !ctl) return S_OK;
          g_controller = ctl;
          g_controller->get_CoreWebView2(&g_web);
          PostMessageW(g_wnd, WM_APP_FOCUSPAGE, 0, 0);  // 3.5.1: at start the frame has the keyboard: the page takes it
#ifdef SARA_TEST_HOOKS
          {
            // Test builds only: the page's prefers-color-scheme as SARA_TEST_SYSTEM_THEME says.
            wchar_t t[8];
            ComPtr<ICoreWebView2_13> w13;
            ComPtr<ICoreWebView2Profile> prof;
            if (GetEnvironmentVariableW(L"SARA_TEST_SYSTEM_THEME", t, 8) > 0 && SUCCEEDED(g_web.As(&w13)) && SUCCEEDED(w13->get_Profile(&prof)))
              prof->put_PreferredColorScheme(wcscmp(t, L"light") == 0 ? COREWEBVIEW2_PREFERRED_COLOR_SCHEME_LIGHT : COREWEBVIEW2_PREFERRED_COLOR_SCHEME_DARK);
          }
#endif
          // Save to my PC (save-files.cpp): her files straight into a folder on this computer.
          sarasave::attach(g_web.Get(), {g_wnd, [](const wchar_t* k) { return getPref(k); }, [](const wchar_t* k, const std::wstring& v) { setPref(k, v); }, reply, [] { return g_server; }, logLine, testRun() ? dataDir() : L""});
          // Phase 75: the theme colour behind every page (no white flash on start, navigation or resize).
          ComPtr<ICoreWebView2Controller2> c2;
          COLORREF bg = themeColor();
          if (SUCCEEDED(g_controller.As(&c2))) c2->put_DefaultBackgroundColor({(BYTE)(g_mica ? 0 : 255), GetRValue(bg), GetGValue(bg), GetBValue(bg)});

          ComPtr<ICoreWebView2Settings> settings;
          g_web->get_Settings(&settings);
          settings->put_AreDevToolsEnabled(FALSE);
          settings->put_IsStatusBarEnabled(FALSE);
          // Phase 75: CSS app-region: drag in the page's header moves the window (double-click
          // maximizes). A WebView2 without it keeps the normal title bar.
          ComPtr<ICoreWebView2Settings9> s9;
          bool regions = SUCCEEDED(settings.As(&s9)) && SUCCEEDED(s9->put_IsNonClientRegionSupportEnabled(TRUE));
          g_regions = regions;
          if (!regions && g_wantCustomFrame) {
            logLine(L"this WebView2 has no app-region support: the normal title bar is used");
            g_wantCustomFrame = false;
            setCustomFrame(false);
          }
          layoutWebView();
          // Phase 75 stage 2: the quick-ask page (and "Now") for this server, in the same profile.
          if (g_qaServer != g_server) {
            g_now = NowState{};
            loadCachedFace();
            updateTrayTip();
            // 3.5.2: another server, another face and name (the cached ones until its page says).
            loadCachedIcon();
            applyCompanionIcon();
            applyCompanionName(companionName());
          }
          ensureQuickAsk();
          ComPtr<ICoreWebView2Settings2> s2;
          if (SUCCEEDED(settings.As(&s2))) {
            LPWSTR ua = nullptr;
            s2->get_UserAgent(&ua);
            std::wstring full = std::wstring(ua ? ua : L"") + L" SaraDesktop/1 (Windows)";
            CoTaskMemFree(ua);
            s2->put_UserAgent(full.c_str());
          }

          // Only the owner's server opens inside the app; other links go to the browser.
          g_web->add_NavigationStarting(Callback<ICoreWebView2NavigationStartingEventHandler>([](ICoreWebView2*, ICoreWebView2NavigationStartingEventArgs* a) -> HRESULT {
            LPWSTR uri = nullptr;
            a->get_Uri(&uri);
            std::wstring u = uri ? uri : L"";
            CoTaskMemFree(uri);
            if (u.rfind(L"data:", 0) == 0 || u.rfind(L"about:", 0) == 0 || sameOrigin(u)) {
              // Another place (a server, the app's own page): its page says again whether it draws the strip.
              if (g_pageTitle && pageOrigin(u) != g_pageTitleOrigin) setPageTitle(false, L"");
              setFramePageLocal(pageOrigin(u) == L"local");
              return S_OK;
            }
            a->put_Cancel(TRUE);
            if (u.rfind(L"http", 0) == 0) ShellExecuteW(nullptr, L"open", u.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
            return S_OK;
          }).Get(), nullptr);
          g_web->add_NewWindowRequested(Callback<ICoreWebView2NewWindowRequestedEventHandler>([](ICoreWebView2*, ICoreWebView2NewWindowRequestedEventArgs* a) -> HRESULT {
            LPWSTR uri = nullptr;
            a->get_Uri(&uri);
            std::wstring u = uri ? uri : L"";
            CoTaskMemFree(uri);
            a->put_Handled(TRUE);
            if (u.rfind(L"http", 0) == 0) ShellExecuteW(nullptr, L"open", u.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
            return S_OK;
          }).Get(), nullptr);
          // Can't reach the server: a friendly page with Try again.
          g_web->add_NavigationCompleted(Callback<ICoreWebView2NavigationCompletedEventHandler>([](ICoreWebView2* w, ICoreWebView2NavigationCompletedEventArgs* a) -> HRESULT {
            BOOL ok = TRUE;
            a->get_IsSuccess(&ok);
            COREWEBVIEW2_WEB_ERROR_STATUS st;
            a->get_WebErrorStatus(&st);
            LPWSTR uri = nullptr;
            w->get_Source(&uri);
            std::wstring u = uri ? uri : L"";
            CoTaskMemFree(uri);
            if (!ok && sameOrigin(u) && st != COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED) showOffline();
            // Phase 75 stage 3: files that came while her page wasn't there yet.
            if (ok && sameOrigin(u)) deliverFiles();
            // Phase 68: removing a server that wasn't in use: now it's open, sign out there.
            if (!g_removeAfterLoad.empty() && g_removeAfterLoad == g_profile && sameOrigin(u)) {
              g_removeAfterLoad.clear();
              removeActive();
            }
            return S_OK;
          }).Get(), nullptr);
          // Microphone (calls, voice messages), the camera (video calls, Phase 69: only after the owner
          // turns it on in the call) and notifications: allowed for the owner's server only.
          g_web->add_PermissionRequested(Callback<ICoreWebView2PermissionRequestedEventHandler>([](ICoreWebView2*, ICoreWebView2PermissionRequestedEventArgs* a) -> HRESULT {
            LPWSTR uri = nullptr;
            a->get_Uri(&uri);
            std::wstring u = uri ? uri : L"";
            CoTaskMemFree(uri);
            COREWEBVIEW2_PERMISSION_KIND k;
            a->get_PermissionKind(&k);
            bool wanted = k == COREWEBVIEW2_PERMISSION_KIND_MICROPHONE || k == COREWEBVIEW2_PERMISSION_KIND_CAMERA || k == COREWEBVIEW2_PERMISSION_KIND_NOTIFICATIONS || k == COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ;
            // Save to my PC: the app's own downloads of her files (save-files.cpp), only while one is asked for.
            if (k == COREWEBVIEW2_PERMISSION_KIND_MULTIPLE_AUTOMATIC_DOWNLOADS && sarasave::pending()) wanted = true;
            a->put_State(sameOrigin(u) && wanted ? COREWEBVIEW2_PERMISSION_STATE_ALLOW : COREWEBVIEW2_PERMISSION_STATE_DEFAULT);
            return S_OK;
          }).Get(), nullptr);
          g_web->add_WebMessageReceived(Callback<ICoreWebView2WebMessageReceivedEventHandler>([](ICoreWebView2*, ICoreWebView2WebMessageReceivedEventArgs* a) -> HRESULT {
            LPWSTR json = nullptr, src = nullptr;
            a->get_WebMessageAsJson(&json);
            a->get_Source(&src);
            std::wstring j = json ? json : L"", s = src ? src : L"";
            CoTaskMemFree(json);
            CoTaskMemFree(src);
            onMessage(j, s);
            return S_OK;
          }).Get(), nullptr);
          // LAGFIX (docs/design/LAGFIX.md): the page's own thread too busy to answer for seconds (WebView2
          // says "unresponsive") or its process gone: one line in desktop.log, so a stuck-feeling app can be
          // told apart from a stuck window thread ("slow ui:"). Nothing is reloaded or shown.
          g_web->add_ProcessFailed(Callback<ICoreWebView2ProcessFailedEventHandler>([](ICoreWebView2*, ICoreWebView2ProcessFailedEventArgs* a) -> HRESULT {
            COREWEBVIEW2_PROCESS_FAILED_KIND k;
            if (FAILED(a->get_ProcessFailedKind(&k))) return S_OK;
            static ULONGLONG lastSaid = 0;
            if (k == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE) {
              if (GetTickCount64() - lastSaid > 60000) logLine(L"page busy: the page didn't answer for several seconds (WebView2: unresponsive)");
              lastSaid = GetTickCount64();
            } else logLine(L"page process failed: kind " + std::to_wstring((int)k));
            return S_OK;
          }).Get(), nullptr);
          // Phase 75 stage 3: a web Notification from the page (new Notification(), a service
          // worker's) becomes the app's own toast, under the same one-per-event rule, never a second one.
          ComPtr<ICoreWebView2_24> w24;
          if (SUCCEEDED(g_web.As(&w24))) {
            w24->add_NotificationReceived(Callback<ICoreWebView2NotificationReceivedEventHandler>([](ICoreWebView2*, ICoreWebView2NotificationReceivedEventArgs* a) -> HRESULT {
              a->put_Handled(TRUE);
              LPWSTR origin = nullptr;
              a->get_SenderOrigin(&origin);
              bool mine = origin && sameOrigin(origin);
              CoTaskMemFree(origin);
              ComPtr<ICoreWebView2Notification> n;
              if (!mine || FAILED(a->get_Notification(&n)) || !n) return S_OK;
              LPWSTR title = nullptr, body = nullptr;
              n->get_Title(&title);
              n->get_Body(&body);
              notifyFromPage(title ? title : BRAND_W, body ? body : L"", L"");
              CoTaskMemFree(title);
              CoTaskMemFree(body);
              n->ReportShown();
              return S_OK;
            }).Get(), nullptr);
          }
          // Phase 75: window.saraShell and <html class="shell-windows"> before any page script.
          g_web->AddScriptToExecuteOnDocumentCreated(shellScript().c_str(), nullptr);
          // Open the server only once the bridge script is registered, or the first page misses it.
          g_web->AddScriptToExecuteOnDocumentCreated(kShim, Callback<ICoreWebView2AddScriptToExecuteOnDocumentCreatedCompletedHandler>([](HRESULT, LPCWSTR) -> HRESULT {
            // Phase 55: the installer set the address of a Sara elsewhere: the first start goes
            // straight to her sign-in with a code.
            if (getPref(L"pairNext") == L"1") {
              setPref(L"pairNext", L"");
              if (!g_server.empty()) {
                openServer(L"/pair");
                return S_OK;
              }
            }
            std::wstring path = g_nextPath;
            g_nextPath = L"/";
            openServer(path);
            return S_OK;
          }).Get());
          return S_OK;
  });
  ComPtr<ICoreWebView2Environment10> env10;
  if (!g_profile.empty() && g_profile != L"s1" && SUCCEEDED(g_env.As(&env10))) {
    ComPtr<ICoreWebView2ControllerOptions> opts;
    if (SUCCEEDED(env10->CreateCoreWebView2ControllerOptions(&opts))) {
      opts->put_ProfileName((L"sara-" + g_profile).c_str());
      env10->CreateCoreWebView2ControllerWithOptions(g_wnd, opts.Get(), done.Get());
      return;
    }
  }
  g_env->CreateCoreWebView2Controller(g_wnd, done.Get());
}

static void createWebView() {
  std::wstring userData = dataDir() + L"\\WebView";
  HRESULT hr = CreateCoreWebView2EnvironmentWithOptions(
      nullptr, userData.c_str(), nullptr,
      Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>([](HRESULT res, ICoreWebView2Environment* env) -> HRESULT {
        if (FAILED(res) || !env) {
          if (MessageBoxW(g_wnd, BRAND_W L" needs Microsoft Edge WebView2, which is part of Windows 11 and most Windows 10 PCs. Open the download page?", BRAND_W, MB_YESNO | MB_ICONWARNING | MB_SETFOREGROUND) == IDYES)
            ShellExecuteW(nullptr, L"open", L"https://developer.microsoft.com/microsoft-edge/webview2/", nullptr, nullptr, SW_SHOWNORMAL);
          PostQuitMessage(1);
          return S_OK;
        }
        g_env = env;
        createController();
        return S_OK;
      }).Get());
  if (FAILED(hr)) {
    MessageBoxW(g_wnd, BRAND_W L" couldn't start Microsoft Edge WebView2.", BRAND_W, MB_ICONERROR);
    PostQuitMessage(1);
  }
}

static void saveWindowPlace() {
  WINDOWPLACEMENT wp{sizeof(wp)};
  if (!GetWindowPlacement(g_wnd, &wp)) return;
  RECT& r = wp.rcNormalPosition;
  setPref(L"window", std::to_wstring(r.left) + L"," + std::to_wstring(r.top) + L"," + std::to_wstring(r.right) + L"," + std::to_wstring(r.bottom) + L"," + (wp.showCmd == SW_SHOWMAXIMIZED ? L"1" : L"0"));
}

/** Phase 75: the window's own hit test while the page draws into the title area. DWM answers for
 *  its caption buttons first (hover, clicks and the snap layouts flyout on maximize). */
static LRESULT customFrameHitTest(HWND h, WPARAM wp, LPARAM lp) {
  LRESULT hit = DefWindowProcW(h, WM_NCHITTEST, wp, lp);
  if (hit != HTCLIENT) return hit;  // the side and bottom borders stay Windows' own
  POINT pt{GET_X_LPARAM(lp), GET_Y_LPARAM(lp)};
  ScreenToClient(h, &pt);
  RECT rc;
  GetClientRect(h, &rc);
  // DWM doesn't always answer for its buttons (maximized, the window hangs over the screen edge):
  // the same three buttons by position, so clicks, the restore button and snap layouts still work.
  RECT btn = captionButtons();
  if (!IsRectEmpty(&btn) && PtInRect(&btn, pt)) {
    int third = (btn.right - btn.left) / 3;
    if (pt.x < btn.left + third) return HTMINBUTTON;
    if (pt.x < btn.left + 2 * third) return HTMAXBUTTON;
    return HTCLOSE;
  }
  int band = topResizeBand();
  if (band > 0 && pt.y < band) {
    UINT dpi = windowDpi();
    int corner = GetSystemMetricsForDpi(SM_CXSIZEFRAME, dpi) + GetSystemMetricsForDpi(SM_CXPADDEDBORDER, dpi) + GetSystemMetricsForDpi(SM_CXSIZE, dpi) / 2;
    if (pt.x < corner) return HTTOPLEFT;
    if (pt.x >= rc.right - corner) return HTTOPRIGHT;
    return HTTOP;
  }
  // The strip beside the caption buttons (the page covers the rest and answers with app-region).
  if (pt.y < titlebarPx()) return HTCAPTION;
  return HTCLIENT;
}

#ifdef SARA_TEST_HOOKS
/** LAGFIX, test builds only: a thread asks the window for a no-op answer (WM_NULL) every 100 ms and
 *  writes how long the answer took to <test dir>/ui-heartbeat.log: one summary line every 5 s (worst,
 *  p95, how many) and a line for every answer slower than 200 ms. A live check reads it while a chat
 *  streams; nothing of this is in release builds. */
static void startUiHeartbeat() {
  std::wstring path = dataDir() + L"\\ui-heartbeat.log";
  std::thread([path] {
    std::vector<DWORD> window;
    ULONGLONG since = GetTickCount64();
    auto say = [&path](const std::wstring& line) {
      FILE* f = nullptr;
      if (_wfopen_s(&f, path.c_str(), L"a, ccs=UTF-8") == 0 && f) {
        fwprintf(f, L"%llu %s\n", (unsigned long long)GetTickCount64(), line.c_str());
        fclose(f);
      }
    };
    for (;;) {
      Sleep(100);
      if (!g_wnd) continue;
      ULONGLONG t0 = GetTickCount64();
      DWORD_PTR r = 0;
      LRESULT ok = SendMessageTimeoutW(g_wnd, WM_NULL, 0, 0, SMTO_NORMAL, 20000, &r);
      DWORD took = (DWORD)(GetTickCount64() - t0);
      window.push_back(ok ? took : 20000);
      if (took >= 200) say(L"stall " + std::to_wstring(took) + L" ms");
      if (GetTickCount64() - since >= 5000) {
        std::vector<DWORD> s = window;
        std::sort(s.begin(), s.end());
        DWORD worst = s.empty() ? 0 : s.back(), p95 = s.empty() ? 0 : s[(s.size() * 95) / 100 < s.size() ? (s.size() * 95) / 100 : s.size() - 1];
        say(L"window worst=" + std::to_wstring(worst) + L" p95=" + std::to_wstring(p95) + L" n=" + std::to_wstring(s.size()) + L" slowLoop=" + std::to_wstring(g_loopWatch.slowCount()) + L" worstLoop=" + std::to_wstring(g_loopWatch.worst()));
        window.clear();
        since = GetTickCount64();
      }
    }
  }).detach();
}
#endif

static LRESULT CALLBACK WndProc(HWND h, UINT msg, WPARAM wp, LPARAM lp) {
  // U2.8: the taskbar button was (re)made (Explorer restarted): lay the count on it again.
  if (g_taskbarCreatedMsg && msg == g_taskbarCreatedMsg) {
    g_taskbar.Reset();
    g_badgeShown = -1;
    applyBadge();
    return 0;
  }
  if (g_customFrame) {
    LRESULT r = 0;
    if (DwmDefWindowProc(h, msg, wp, lp, &r)) return r;  // the caption buttons
  }
  switch (msg) {
    case WM_NCCALCSIZE:
      if (g_customFrame && wp) {
        // Keep Windows' left, right and bottom borders; take the title bar away (the page draws
        // there). Maximized, the window hangs over the screen edge by the border: keep it visible.
        auto* p = reinterpret_cast<NCCALCSIZE_PARAMS*>(lp);
        LONG top = p->rgrc[0].top;
        DefWindowProcW(h, msg, wp, lp);
        p->rgrc[0].top = top;
        if (IsZoomed(h)) {
          UINT dpi = GetDpiForWindow(h);
          p->rgrc[0].top += GetSystemMetricsForDpi(SM_CYSIZEFRAME, dpi) + GetSystemMetricsForDpi(SM_CXPADDEDBORDER, dpi);
        }
        return 0;
      }
      break;
    case WM_NCHITTEST:
      if (g_customFrame) return customFrameHitTest(h, wp, lp);
      break;
    case WM_ACTIVATE:
      extendFrame();
      // 3.5.1: activated without a click in the page, Windows gives the keyboard to this frame: once
      // DefWindowProc has done that, the page takes it (focusPageIfFrame).
      if (LOWORD(wp) != WA_INACTIVE && !HIWORD(wp)) PostMessageW(h, WM_APP_FOCUSPAGE, 0, 0);
      break;
    case WM_SETFOCUS:
      if (g_controller && !IsIconic(h)) {
        g_controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);  // 3.5.1: the frame never keeps the keyboard
        return 0;
      }
      break;
    case WM_KEYDOWN:
    case WM_CHAR:
      focusPage(h);  // 3.5.1: a key landed on the frame (lost): the next ones go to the page
      break;
    case WM_ACTIVATEAPP:
      // 3.5.1: coming to the front while already this thread's active window (at start, when it was
      // shown behind another app) sends no WM_ACTIVATE: check the keyboard here too.
      if (wp) PostMessageW(h, WM_APP_FOCUSPAGE, 0, 0);
      break;
    case WM_APP_FOCUSPAGE:
      focusPageIfFrame();
      return 0;
    case WM_ERASEBKGND:
      return 1;  // WM_PAINT fills it (no flash of the old colour)
    case WM_PAINT: {
      // The top resize band and the place under the caption buttons: the theme colour, fully
      // opaque (plain GDI leaves alpha 0, which DWM shows see-through in the extended frame).
      PAINTSTRUCT ps;
      HDC dc = BeginPaint(h, &ps);
      HDC buf = nullptr;
      HPAINTBUFFER pb = BeginBufferedPaint(dc, &ps.rcPaint, BPBF_TOPDOWNDIB, nullptr, &buf);
      // With Mica all of it is see-through (black, alpha 0) and Mica shows.
      HBRUSH b = g_mica ? (HBRUSH)GetStockObject(BLACK_BRUSH) : CreateSolidBrush(themeColor());
      if (!pb && !g_paintFallback) {
        // Fred fix A: without the buffer the fill has no alpha and DWM may show its own frame there.
        g_paintFallback = true;
        logLine(L"frame: buffered paint failed (" + std::to_wstring(GetLastError()) + L"): the top is painted without alpha");
      }
      FillRect(pb ? buf : dc, &ps.rcPaint, b);
      if (!g_mica) DeleteObject(b);
      if (pb && g_customFrame && !g_pageTitle && !g_mica) {
        // The app's own title strip (the page doesn't draw one): her icon and "Sara".
        HDC t = buf;
        UINT dpi = windowDpi();
        int strip = titlebarPx(), icon = GetSystemMetricsForDpi(SM_CXSMICON, dpi), pad = MulDiv(14, (int)dpi, 96);
        int top = topResizeBand();
        int mid = top + (strip - top) / 2;
        if (HICON ic = baseIcon(icon)) {  // 3.5.2: her face when the server has one
          DrawIconEx(t, pad, mid - icon / 2, ic, icon, icon, 0, nullptr, DI_NORMAL);
          DestroyIcon(ic);
        }
        NONCLIENTMETRICSW ncm{sizeof(ncm)};
        SystemParametersInfoForDpi(SPI_GETNONCLIENTMETRICS, sizeof(ncm), &ncm, 0, dpi);
        HFONT f = CreateFontIndirectW(&ncm.lfCaptionFont);
        HGDIOBJ oldFont = SelectObject(t, f);
        SetBkMode(t, TRANSPARENT);
        SetTextColor(t, g_day ? RGB(0x24, 0x1c, 0x2b) : RGB(0xee, 0xe9, 0xf3));
        RECT tr{pad + icon + MulDiv(10, (int)dpi, 96), top, MulDiv(400, (int)dpi, 96), strip};
        DrawTextW(t, companionName().c_str(), -1, &tr, DT_SINGLELINE | DT_VCENTER | DT_NOPREFIX);
        SelectObject(t, oldFont);
        DeleteObject(f);
      }
      if (pb) {
        BufferedPaintSetAlpha(pb, &ps.rcPaint, g_mica ? 0 : 255);
        // Under DWM's caption buttons: see-through (the frame there is the theme colour), or the
        // paint hides them.
        RECT btn = captionButtons();
        if (!IsRectEmpty(&btn)) {
          FillRect(buf, &btn, (HBRUSH)GetStockObject(BLACK_BRUSH));
          BufferedPaintSetAlpha(pb, &btn, 0);
        }
        EndBufferedPaint(pb, TRUE);
      }
      EndPaint(h, &ps);
      return 0;
    }
    case WM_DPICHANGED: {
      const RECT* r = reinterpret_cast<const RECT*>(lp);
      SetWindowPos(h, nullptr, r->left, r->top, r->right - r->left, r->bottom - r->top, SWP_NOZORDER | SWP_NOACTIVATE);
      if (!g_iconPng.empty()) applyCompanionIcon();  // 3.5.2: her face at this screen's icon sizes
      extendFrame();
      layoutWebView();
      return 0;
    }
    case WM_SETTINGCHANGE:
      // Windows switched light/dark while the page follows the system.
      if (g_themePref == L"system" && lp && wcscmp(reinterpret_cast<const wchar_t*>(lp), L"ImmersiveColorSet") == 0 && resolveDay(L"system") != g_day) {
        g_day = !g_day;
        applyTheme();
      }
      break;
    case WM_SIZE:
      extendFrame();
      layoutWebView();
      return 0;
    case WM_CLOSE:
      saveWindowPlace();
      if (!g_quitting && prefOn(L"keepRunning", true)) {
        ShowWindow(h, SW_HIDE);
        if (!g_toldAboutTray && getPref(L"toldTray") != L"1") {
          g_toldAboutTray = true;
          setPref(L"toldTray", L"1");
          g_pendingConv.clear();
          notifyPlain(BRAND_W L" is still here", L"It keeps running next to the clock so she can reach you. Right-click its icon to quit.");
        }
        return 0;
      }
      DestroyWindow(h);
      return 0;
    case WM_QUERYENDSESSION:
      return TRUE;
    case WM_ENDSESSION:
      // Windows is signing out, or an installer asks the app to close (Restart Manager): really quit.
      if (wp) {
        g_quitting = true;
        saveWindowPlace();
        DestroyWindow(h);
      }
      return 0;
    case WM_HOTKEY:
      // Phase 75 stage 2: the quick-ask shortcut, from any app.
      if (wp == kHotkeyId) quickAskHotkey();  // toggleQuickAsk() with what's selected in the app in front
      if (wp == kTalkHotkeyId) talkHotkey();  // Phase 126: Talk to Sara (wakeTalk), held: push-to-talk
      return 0;
    case WM_DESTROY:
      UnregisterHotKey(h, kHotkeyId);
      setRelaunchIcon(L"");  // 3.5.2: a window's taskbar properties are removed before it closes
      UnregisterHotKey(h, kTalkHotkeyId);
      sarawake::stop();  // Phase 126: the microphone closes with the app
      WTSUnRegisterSessionNotification(h);
      sarahands::stop();  // Phase 87: the connection and the Sara browser close with the app
      saratoast::unregisterActivator();
      KillTimer(h, kNowTimer);
      KillTimer(h, kUpdateTimer);
      KillTimer(h, kCountsTimer);
      KillTimer(h, kCountsGiveUpTimer);
      g_pollQueue.clear();
      if (g_pollCtl) g_pollCtl->Close();
      g_pollCtl.Reset();
      g_pollWeb.Reset();
      if (g_pollWnd) DestroyWindow(g_pollWnd);
      if (g_taskbar) g_taskbar->SetOverlayIcon(h, nullptr, L"");
      closeQuickAskWebView();
      if (g_qa) DestroyWindow(g_qa);
      Shell_NotifyIconW(NIM_DELETE, &g_tray);
      PostQuitMessage(0);
      return 0;
    case WM_APP_SHOW:
      showWindow();
      return 0;
    case WM_APP_BALLOON:
      showBalloonNow();
      return 0;
    case WM_APP_SWITCH:
      if (!g_switchTo.empty()) {
        std::wstring id = g_switchTo, path = g_switchPath;
        g_switchTo.clear();
        showWindow();
        switchTo(id, path.empty() ? L"/" : path);
      }
      return 0;
    case WM_APP_REMOVED:
      afterRemove();
      return 0;
    case WM_APP_UPDATE:
      onUpdateChanged();
      return 0;
    case WM_APP_COUNTS:
      pollFinish();  // U2.11: the next server not in use
      return 0;
    case WM_APP_TOAST:
      runToastQueue();  // Phase 75 stage 3: clicks on her toasts
      return 0;
    case WM_APP_WAKE:
      onWakeMsg(reinterpret_cast<WakeMsg*>(lp));  // Phase 126: from the detector's thread
      return 0;
    case WM_WTSSESSION_CHANGE:
      // Phase 126: Pause while the screen is locked (on by default).
      if (wp == WTS_SESSION_LOCK || wp == WTS_SESSION_UNLOCK) {
        g_wakeLocked = wp == WTS_SESSION_LOCK;
        wakeApply();
      }
      // Computer use: back at the computer, connect now if the connection was lost meanwhile.
      if (wp == WTS_SESSION_UNLOCK && !sarahands::connected()) sarahands::reconnectNow(false);
      return 0;
    case WM_POWERBROADCAST:
      // Computer use: after sleep the old connection is dead even if it looks open: make a new one now.
      if (wp == PBT_APMRESUMEAUTOMATIC || wp == PBT_APMRESUMESUSPEND) sarahands::reconnectNow(true);
      return TRUE;
    case WM_APP_NETCHANGE:
      SetTimer(h, kHandsNetTimer, 3000, nullptr);
      return 0;
    case WM_COPYDATA: {
      // Phase 75 stage 3: a second start (Send To, Sara.exe <files>) hands its files over.
      auto* cd = reinterpret_cast<const COPYDATASTRUCT*>(lp);
      if (!cd || cd->dwData != kCopyFiles || !cd->lpData || cd->cbData == 0 || cd->cbData > 64 * 1024 || cd->cbData % sizeof(wchar_t)) return FALSE;
      std::wstring all(static_cast<const wchar_t*>(cd->lpData), cd->cbData / sizeof(wchar_t));
      std::vector<std::wstring> paths;
      size_t a = 0;
      for (size_t b; (b = all.find(L'\n', a)) != std::wstring::npos; a = b + 1) paths.push_back(all.substr(a, b - a));
      paths.push_back(all.substr(a));
      takeFiles(paths);
      return TRUE;
    }
    case WM_TIMER:
      if (wp == kHandsNetTimer) {
        // The network changed (Wi-Fi, VPN, cable): connect now when not connected (an open one is kept).
        KillTimer(h, kHandsNetTimer);
        if (!sarahands::connected()) sarahands::reconnectNow(false);
      }
      if (wp == kRemoveTimer) finishRemove();
      if (wp == kNowTimer) refreshNow();
      if (wp == kUpdateTimer) updateTick();
      if (wp == kCountsTimer) {
        SetTimer(h, kCountsTimer, testNumber(L"SARA_TEST_COUNTS_MS", 120000), nullptr);
        pollOthers();
      }
      if (wp == kCountsGiveUpTimer && !g_pollId.empty()) {
        logLine(L"counts: " + g_pollId + L" didn't answer");
        pollFinish();
      }
      if (wp == kPttTimer) pttTick();  // push-to-talk: the talk shortcut let go / Esc
      if (wp == kScreenTimer) screenTick();          // V4.5: one look at the window in front
      if (wp == kScreenHideTimer) screenHideTick();  // V4.5: the bubble goes away by itself
      if (wp == kWakeTryTimer) {
        // Phase 126: Try it: 20 seconds of listening, the labels heard, nothing asked.
        KillTimer(h, kWakeTryTimer);
        std::wstring list = L"[";
        for (auto& x : g_wakeTryHits) list += (list.size() > 1 ? L"," : L"") + std::wstring(L"\"") + std::wstring(x.begin(), x.end()) + L"\"";
        list += L"]";
        std::wstring rid = g_wakeTryReply;
        g_wakeTryReply.clear();
        g_wakeTryHits.clear();
        if (!wakePref(L"wakeOn", false)) sarawake::stop();
        reply(rid, L"{\"hits\":" + list + L"}");
        wakeApply();
      }
      if (wp == kWakePauseTimer) {
        KillTimer(h, kWakePauseTimer);
        g_wakePauseUntil = 0;
        wakeApply();
      }
      return 0;
    case WM_APP_SCREEN:
      screenLooked((sarawatch::Look*)lp);
      return 0;
    case WM_APP_TRAY:
      switch (LOWORD(lp)) {
        case WM_LBUTTONUP:
        case NIN_SELECT:
        case NIN_KEYSELECT:
          showWindow();
          break;
        case WM_CONTEXTMENU:
        case WM_RBUTTONUP:
          g_loopWatch.modal();  // LAGFIX: the menu's own loop keeps the window answering
          trayMenu();
          break;
        case NIN_BALLOONUSERCLICK:
          showWindow();
          if (!g_pendingConv.empty() && g_web) g_web->PostWebMessageAsJson((L"{\"open\":\"" + jsonEscape(g_pendingConv) + L"\"}").c_str());
          g_pendingConv.clear();
          break;
      }
      return 0;
    case WM_COMMAND:
      switch (LOWORD(wp)) {
        case ID_OPEN: showWindow(); break;
        case ID_APP_UPDATE: updateNow(false); break;
        case ID_LOGIN: setStartAtLogin(!startAtLogin()); break;
        case ID_SETTINGS: openView(L"settings"); break;
        case ID_HELP: openView(L"help"); break;
        case ID_CHANGE: changeServerFromMenu(); break;
        case ID_HEADER: showWindow(); break;
        case ID_ASK: showQuickAsk(); break;
        case ID_WAKE_TALK: wakeTalk(); break;
        case ID_SPEAK_REPLIES: toggleSpeakReplies(); break;
        case ID_QA_SELECTION: setPref(L"quickAskSelection", prefOn(L"quickAskSelection", true) ? L"0" : L"1"); break;
        case ID_SCREEN_PAUSE: g_watch.pause(3600000, nowMs()); break;
        case ID_SCREEN_RESUME: g_watch.pause(0, nowMs()); break;
        case ID_ALWAYS_OFF: alwaysOffFromTray(); break;
        case ID_WAKE_ON:
          // Switching on needs the consent card and the download: that's on Settings → Hey Sara.
          if (wakePref(L"wakeOn", false)) {
            setPref(L"wakeOn", L"0");
            wakeApply();
          } else if (sarawake::packReady(sarawake::packDir())) {
            setPref(L"wakeOn", L"1");
            wakeApply();
          } else openView(L"settings");
          break;
        case ID_WAKE_PAUSE:
          g_wakePauseUntil = GetTickCount64() + 3600000;
          SetTimer(g_wnd, kWakePauseTimer, 3600000, nullptr);
          wakeApply();
          break;
        case ID_WAKE_RESUME:
          g_wakePauseUntil = 0;
          KillTimer(g_wnd, kWakePauseTimer);
          wakeApply();
          break;
        case ID_WAKE_SETTINGS: openView(L"settings"); break;
        case ID_SHORTCUT_OFF: setShortcut(L"off"); break;
        case ID_SENDTO: setSendTo(!sendToOn()); break;
        case ID_HANDS_STOP: sarahands::pressStop(); break;
        case ID_HANDS_OFF: handsOff(); break;
        case ID_HANDS_RESUME: sarahands::resume(); break;
        case ID_HANDS_LOG: {
          // Phase 88: her local record (plain text, no pictures), opened for the owner.
          std::wstring f = dataDir() + L"\\hands-log.txt";
          if (GetFileAttributesW(f.c_str()) == INVALID_FILE_ATTRIBUTES) CloseHandle(CreateFileW(f.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW, FILE_ATTRIBUTE_NORMAL, nullptr));
          ShellExecuteW(nullptr, L"open", f.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
          break;
        }
        default:
          if (LOWORD(wp) >= ID_NOW0 && LOWORD(wp) < ID_NOW0 + kNowMax) {
            size_t i = LOWORD(wp) - ID_NOW0;
            if (i < g_menuNow.size()) {
              showWindow();
              openConversation(g_menuNow[i].conv);
            }
          } else if (LOWORD(wp) >= ID_ALLOW0 && LOWORD(wp) < ID_DENY0 + kNowMax) {
            // Allow / Deny an approval from the tray, as on its card in the chat.
            bool allow = LOWORD(wp) < ID_DENY0;
            size_t i = LOWORD(wp) - (allow ? ID_ALLOW0 : ID_DENY0);
            if (i < g_menuNow.size() && g_menuNow[i].kind == L"approval") decideFromTray(g_menuNow[i].id, allow);
          } else if (LOWORD(wp) >= ID_SHORTCUT0 && LOWORD(wp) < ID_SHORTCUT0 + std::size(kShortcuts)) {
            setShortcut(kShortcuts[LOWORD(wp) - ID_SHORTCUT0].id);
          }
          if (LOWORD(wp) >= ID_SERVER0 && LOWORD(wp) < ID_SERVER0 + 50) {
            auto list = profiles();
            size_t i = LOWORD(wp) - ID_SERVER0;
            if (i < list.size()) {
              showWindow();
              switchTo(list[i].id);
            }
          }
          break;
        case ID_QUIT:
          // "Update the app by itself": a downloaded update installs now, as the app closes (not relaunched).
          if (saraupdate::mayInstallByItself() && !sarahands::busy()) saraupdate::install(false, false);
          g_quitting = true;
          SendMessageW(h, WM_CLOSE, 0, 0);
          break;
      }
      return 0;
  }
  return DefWindowProcW(h, msg, wp, lp);
}

/** Phase 75 stage 3: the running Sara's window, for a second start (shared by name, so a test run
 *  and the real app never find each other's window by its class). */
static HANDLE g_windowShare = nullptr;
/** A test run's single-instance names carry its data folder, so two test runs on one PC (another
 *  session's, the app's update test) never take each other for "already running". */
static std::wstring testRunTag() {
  std::wstring d = dataDir(), tag;
  unsigned h = 2166136261u;
  for (wchar_t c : d) h = (h ^ (unsigned)towlower(c)) * 16777619u;
  wchar_t b[16];
  swprintf_s(b, L"%08x", h);
  return b;
}
static std::wstring windowShareName() { return testRun() ? L"Local\\SaraDesktopAppTestWindow-" + testRunTag() : L"Local\\SaraDesktopAppWindow"; }
static void shareWindow(HWND w) {
  g_windowShare = CreateFileMappingW(INVALID_HANDLE_VALUE, nullptr, PAGE_READWRITE, 0, sizeof(unsigned long long), windowShareName().c_str());
  if (!g_windowShare) return;
  if (auto* v = static_cast<unsigned long long*>(MapViewOfFile(g_windowShare, FILE_MAP_WRITE, 0, 0, sizeof(unsigned long long)))) {
    *v = (unsigned long long)(ULONG_PTR)w;
    UnmapViewOfFile(v);
  }
}
static HWND sharedWindow() {
  HWND w = nullptr;
  if (HANDLE m = OpenFileMappingW(FILE_MAP_READ, FALSE, windowShareName().c_str())) {
    if (auto* v = static_cast<unsigned long long*>(MapViewOfFile(m, FILE_MAP_READ, 0, 0, sizeof(unsigned long long)))) {
      w = (HWND)(ULONG_PTR)*v;
      UnmapViewOfFile(v);
    }
    CloseHandle(m);
  }
  wchar_t cls[64] = L"";
  if (w && (!IsWindow(w) || !GetClassNameW(w, cls, 64) || wcscmp(cls, kWindowClass) != 0)) w = nullptr;
  // A Sara from before 2.7 doesn't share it: found by its class, as before (never for a test run).
  if (!w && !testRun()) w = FindWindowW(kWindowClass, nullptr);
  return w;
}

int WINAPI wWinMain(HINSTANCE inst, HINSTANCE, LPWSTR cmd, int show) {
  g_inst = inst;
  // The app's update watcher (a copy of Sara.exe in <data>\updates; src/app-update.cpp): installs, then starts the app again.
  if (wcsstr(cmd, L"--apply-update")) return saraupdate::runWatcher();
  // Phase 126: Sara.exe --test-wake <pack folder> <wav> [keywords file]: the native check (WAKE.md §12).
  if (wcsstr(cmd, L"--test-wake")) {
    int argc = 0;
    LPWSTR* argv = CommandLineToArgvW(GetCommandLineW(), &argc);
    int code = argc >= 4 ? sarawake::testWake(argv[2], argv[3], argc >= 5 ? argv[4] : L"") : 64;
    if (argv) LocalFree(argv);
    return code;
  }
  bool background = wcsstr(cmd, L"--background") != nullptr;
  bool portable = wcsstr(cmd, L"--portable") != nullptr;
  // Phase 75 stage 3: who she is to Windows (toasts, taskbar); started by a click on a toast
  // (-ToastActivated, COM's -Embedding); files from Send To or "Sara.exe <files>".
  SetCurrentProcessExplicitAppUserModelID(aumid());
  bool fromToast = wcsstr(cmd, L"-ToastActivated") != nullptr || wcsstr(cmd, L"-Embedding") != nullptr;
  if (fromToast) background = true;  // the click itself says whether to show the window
  std::vector<std::wstring> files;
  {
    int argc = 0;
    LPWSTR* argv = CommandLineToArgvW(GetCommandLineW(), &argc);
    for (int i = 1; argv && i < argc; i++) {
      if (wcscmp(argv[i], L"--server") == 0) {
        i++;
        continue;
      }
      if (argv[i][0] == L'-') continue;  // --background, --portable, -ToastActivated, …
      files.push_back(argv[i]);
    }
    if (argv) LocalFree(argv);
    files = realFiles(files);
  }
  if (wcsstr(cmd, L"--uninstall")) {
    CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    uninstall();
    return 0;
  }
  // One Sara at a time: a second start just shows the first.
  HANDLE single = CreateMutexW(nullptr, TRUE, testRun() ? (L"Local\\SaraDesktopAppTest-" + testRunTag()).c_str() : L"Local\\SaraDesktopApp");
  if (GetLastError() == ERROR_ALREADY_EXISTS) {
    // Phase 75 stage 3: files go to the running Sara (WM_COPYDATA); otherwise she just shows up.
    if (HWND other = sharedWindow()) {
      DWORD pid = 0;
      GetWindowThreadProcessId(other, &pid);
      AllowSetForegroundWindow(pid);
      if (!files.empty()) {
        std::wstring all;
        for (auto& f : files) all += (all.empty() ? L"" : L"\n") + f;
        COPYDATASTRUCT cd{kCopyFiles, (DWORD)(all.size() * sizeof(wchar_t)), all.data()};
        DWORD_PTR r = 0;
        SendMessageTimeoutW(other, WM_COPYDATA, 0, (LPARAM)&cd, SMTO_ABORTIFHUNG, 5000, &r);
      } else if (!fromToast) PostMessageW(other, WM_APP_SHOW, 0, 0);
    }
    return 0;
  }
  CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
  // HANKFIX: a downloaded Sara.exe never lists a second Sara next to the one Setup installed.
  if (!portable && !installedBySetup() && !setupInstalled() && installIfNeeded()) {
    CloseHandle(single);
    return 0;
  }
  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
  g_server = getPref(L"server");
  // Phase 46c: the installer's "Open Sara" passes the address of the server it just installed.
  {
    int argc = 0;
    LPWSTR* argv = CommandLineToArgvW(GetCommandLineW(), &argc);
    for (int i = 1; argv && i + 1 < argc; i++) {
      if (wcscmp(argv[i], L"--server") != 0) continue;
      std::wstring o = originOf(argv[i + 1]);
      if (!o.empty()) {
        g_server = o;
        setPref(L"server", o);
        setPref(L"lastServer", o);
      }
    }
    if (argv) LocalFree(argv);
  }
  // Phase 68: the saved servers. Before 1.8 there was one: it becomes s1 with its sign-in. An
  // address set by the installer or --server is a saved one again, or added next to the others.
  migrateProfiles();
  if (!g_server.empty()) activate(profileFor(g_server));
  else {
    std::wstring act = getIni(L"servers", L"active");
    if (!act.empty() && !loadProfile(act).url.empty()) activate(act);
  }

  // Phase 75: the last theme the page showed, and whether the page can draw into the title area:
  // Windows 11 (DWM draws the caption buttons over the page) and a WebView2 runtime with CSS
  // app-region support (ICoreWebView2Settings9, runtime 123+); otherwise the normal title bar.
  g_themePref = getPref(L"theme", L"night");
  if (g_themePref != L"day" && g_themePref != L"system") g_themePref = L"night";
  g_day = resolveDay(g_themePref);
  loadFrameColors();
  // 3.5.2: Mica only once a page asks for it in this run (no page asks any more): a 'mica' kept in
  // desktop.ini by an older page left a Mica box under the caption buttons and the default caption.
  g_wantMica = false;
  {
    LPWSTR rt = nullptr;
    int cmp = -1;
    if (SUCCEEDED(GetAvailableCoreWebView2BrowserVersionString(nullptr, &rt)) && rt) CompareBrowserVersions(rt, L"123.0.2420.47", &cmp);
    logLine(std::wstring(L"WebView2 runtime ") + (rt ? rt : L"(none)") + L", " + osLabel() + L", system " + (systemUsesLight() ? L"light" : L"dark") + L" mode, accent on title bars " +
            [] { DWORD v = 0, n = sizeof(v); RegGetValueW(HKEY_CURRENT_USER, L"Software\\Microsoft\\Windows\\DWM", L"ColorPrevalence", RRF_RT_REG_DWORD, nullptr, &v, &n); return v ? L"on" : L"off"; }() +
            L", high contrast " + [] { HIGHCONTRASTW hc{sizeof(hc)}; return SystemParametersInfoW(SPI_GETHIGHCONTRAST, sizeof(hc), &hc, 0) && (hc.dwFlags & HCF_HIGHCONTRASTON) ? L"on" : L"off"; }());
    CoTaskMemFree(rt);
    g_wantCustomFrame = windowsBuild() >= 22000 && cmp >= 0;
#ifdef SARA_TEST_HOOKS
    wchar_t f[32];
    if (GetEnvironmentVariableW(L"SARA_DESKTOP_FRAME", f, 32) > 0 && wcscmp(f, L"classic") == 0) g_wantCustomFrame = false;
#endif
    g_customFrame = g_wantCustomFrame;
  }
  BufferedPaintInit();

  WNDCLASSEXW wc{sizeof(wc)};
  wc.lpfnWndProc = WndProc;
  wc.hInstance = inst;
  wc.hIcon = LoadIconW(inst, MAKEINTRESOURCEW(IDI_SARA));
  wc.hIconSm = (HICON)LoadImageW(inst, MAKEINTRESOURCEW(IDI_SARA), IMAGE_ICON, GetSystemMetrics(SM_CXSMICON), GetSystemMetrics(SM_CYSMICON), 0);
  wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
  g_bgBrush = CreateSolidBrush(themeColor());
  wc.hbrBackground = g_bgBrush;
  wc.lpszClassName = kWindowClass;
  RegisterClassExW(&wc);
  g_taskbarCreatedMsg = RegisterWindowMessageW(L"TaskbarButtonCreated");  // U2.8

  int x = CW_USEDEFAULT, y = CW_USEDEFAULT, w = 1100, hgt = 780;
  bool maximized = false;
  std::wstring place = getPref(L"window");
  int l, t, r, b, mx;
  if (swscanf_s(place.c_str(), L"%d,%d,%d,%d,%d", &l, &t, &r, &b, &mx) == 5 && r - l > 300 && b - t > 300) {
    x = l; y = t; w = r - l; hgt = b - t; maximized = mx == 1;
  }
  g_wnd = CreateWindowExW(0, kWindowClass, testRun() ? BRAND_W L" (TEST)" : BRAND_W, WS_OVERLAPPEDWINDOW, x, y, w, hgt, nullptr, nullptr, inst, nullptr);
  applyTheme();
  if (g_customFrame) {
    extendFrame();
    SetWindowPos(g_wnd, nullptr, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
  }
  addTray();
  shareWindow(g_wnd);
  // Phase 75 stage 3: toasts (and clicks on them, also the one that started us) and Send To.
  initToasts();
  // 3.5.2: her face and name as this server's page last gave them (the built-in icon for Sara).
  loadCachedIcon();
  applyCompanionIcon();
  applyCompanionName(companionName());
  updateTrayTip();  // ownicon: her cached name on the tray from the start, not "Sara"
  ensureSendTo();
  // Phase 75 stage 2: the quick-ask shortcut (a clash is said once per start), "Now" every 45 s.
  registerShortcut(true);
  SetTimer(g_wnd, kNowTimer, 45000, nullptr);
  screenSync();  // V4.5: the screen companion as it was left (off by default)
  // U2.11: the first ask of the other servers a little after start, then every 2 minutes.
  SetTimer(g_wnd, kCountsTimer, testNumber(L"SARA_TEST_COUNTS_FIRST_MS", 15000), nullptr);
  // Phase 126: the talk shortcut, the screen-lock pause and Hey Sara as it was left (off by default).
  registerTalkShortcut();
  WTSRegisterSessionNotification(g_wnd, NOTIFY_FOR_THIS_SESSION);
  // Computer use: hear about network changes (the callback runs on a system thread: it only posts).
  // (iphlpapi's NotifyIpInterfaceChange, looked up at run time: its header needs winsock2 before windows.h).
  if (HMODULE ip = LoadLibraryW(L"iphlpapi.dll")) {
    using Callback = VOID(WINAPI*)(PVOID, PVOID, int);
    using Notify = DWORD(WINAPI*)(USHORT, Callback, PVOID, BOOLEAN, HANDLE*);
    if (auto notify = reinterpret_cast<Notify>(GetProcAddress(ip, "NotifyIpInterfaceChange"))) {
      static HANDLE note = nullptr;
      notify(0 /* AF_UNSPEC */, [](PVOID, PVOID, int) { if (g_wnd) PostMessageW(g_wnd, WM_APP_NETCHANGE, 0, 0); }, nullptr, FALSE, &note);
    }
  }
  wakeApply();
  if (!background || !files.empty()) ShowWindow(g_wnd, maximized ? SW_SHOWMAXIMIZED : show);
  createWebView();
  initUpdates();  // checks on start (the first tick), then every 6 hours
  if (!files.empty()) takeFiles(files);  // attached once her page has loaded
  if (!g_toastQueue.empty()) PostMessageW(g_wnd, WM_APP_TOAST, 0, 0);

#ifdef SARA_TEST_HOOKS
  startUiHeartbeat();
#endif
  MSG msg;
  while (GetMessageW(&msg, nullptr, 0, 0)) {
    // LAGFIX: one message that keeps this thread busy for seconds is what Windows calls "Not responding".
    g_loopWatch.begin(msg.message, msg.wParam, GetTickCount64());
    TranslateMessage(&msg);
    DispatchMessageW(&msg);
    std::wstring slow = g_loopWatch.end(GetTickCount64());
    if (!slow.empty()) logLine(slow);
  }
  BufferedPaintUnInit();
  CoUninitialize();
  if (g_windowShare) CloseHandle(g_windowShare);
  CloseHandle(single);
  return (int)msg.wParam;
}
