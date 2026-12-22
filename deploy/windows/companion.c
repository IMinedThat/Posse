// Fixed loopback endpoint. Credentials stay in the browser tab.
#include <windows.h>
#include <winhttp.h>
#include <shellapi.h>
#include <string.h>

static int ready(void) {
    HINTERNET session = WinHttpOpen(L"Personal AI Companion", WINHTTP_ACCESS_TYPE_NO_PROXY,
                                    WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
    if (!session) return 0;
    WinHttpSetTimeouts(session, 3000, 3000, 3000, 3000);
    HINTERNET server = WinHttpConnect(session, L"127.0.0.1", 4319, 0);
    HINTERNET request = server ? WinHttpOpenRequest(server, L"GET", L"/", NULL,
                                  WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, 0) : NULL;
    DWORD flags = WINHTTP_DISABLE_REDIRECTS, count = 0;
    char html[4097] = {0};
    int ok = request && WinHttpSetOption(request, WINHTTP_OPTION_DISABLE_FEATURE, &flags, sizeof flags)
        && WinHttpSendRequest(request, NULL, 0, NULL, 0, 0, 0)
        && WinHttpReceiveResponse(request, NULL);
    while (ok && count < sizeof html - 1) {
        DWORD n = 0;
        ok = WinHttpReadData(request, html + count, sizeof html - 1 - count, &n);
        if (!n) break;
        count += n;
    }
    if (request) WinHttpCloseHandle(request);
    if (server) WinHttpCloseHandle(server);
    WinHttpCloseHandle(session);
    return ok && strstr(html, "name=\"local-controller\"") != NULL;
}

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE previous, PWSTR args, int show) {
    int connected = ready();
    if (!wcscmp(args, L"--check")) return connected ? 0 : 1;
    if (!connected) {
        MessageBoxW(NULL, L"Start your private connection to the Posse server on port 4319 and try again.",
                    L"Posse", MB_ICONINFORMATION);
        return 1;
    }
    return (INT_PTR)ShellExecuteW(NULL, L"open", L"http://127.0.0.1:4319/", NULL, NULL, SW_SHOWNORMAL) > 32 ? 0 : 2;
}
