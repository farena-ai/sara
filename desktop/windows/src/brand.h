// T167: the product's name where the app names itself (menus, window and dialog titles, the tray tip,
// notifications). A wide string literal, so it joins other literals: L"Quit " BRAND_W. Her own name
// (companionName()) and every identifier (window classes, AUMID, registry keys, file names, the
// Sara.exe and SaraService.exe names) are not this. test/t106-brand-names.test.ts keeps it equal to
// BRAND in src/identity.ts.
#pragma once
#define BRAND_W L"Noetrel"
#define BRAND_A "Noetrel"  // the same in UTF-8 (the computer-use replies are narrow strings)
