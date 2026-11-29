// SCM callbacks run on Windows threads. Bun receives notifications on its event loop.
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <winsvc.h>

typedef void (*Notify)(void);
static Notify on_start, on_stop, on_exit;
static SERVICE_STATUS_HANDLE service;
static SRWLOCK lock = SRWLOCK_INIT;
static HANDLE done, dispatcher;
static DWORD state, result;

static void report(DWORD next) {
    SERVICE_STATUS status = {0};
    state = next;
    status.dwServiceType = SERVICE_WIN32_OWN_PROCESS;
    status.dwCurrentState = next;
    status.dwControlsAccepted = next == SERVICE_RUNNING ? SERVICE_ACCEPT_STOP | SERVICE_ACCEPT_SHUTDOWN : 0;
    status.dwWin32ExitCode = next == SERVICE_STOPPED ? result : 0;
    if (next == SERVICE_START_PENDING || next == SERVICE_STOP_PENDING) {
        status.dwWaitHint = 30000;
        status.dwCheckPoint = 1;
    }
    SetServiceStatus(service, &status);
}
static void WINAPI control(DWORD code) {
    AcquireSRWLockExclusive(&lock);
    if ((code == SERVICE_CONTROL_STOP || code == SERVICE_CONTROL_SHUTDOWN) && state == SERVICE_RUNNING) {
        report(SERVICE_STOP_PENDING);
        ReleaseSRWLockExclusive(&lock);
        on_stop();
        return;
    }
    if (code == SERVICE_CONTROL_INTERROGATE) report(state);
    ReleaseSRWLockExclusive(&lock);
}
static void WINAPI main_service(DWORD argc, LPWSTR *argv) {
    service = RegisterServiceCtrlHandlerW(L"Kraka", control);
    if (!service) return;
    AcquireSRWLockExclusive(&lock);
    report(SERVICE_START_PENDING);
    ReleaseSRWLockExclusive(&lock);
    on_start();
    WaitForSingleObject(done, INFINITE);
    AcquireSRWLockExclusive(&lock);
    report(SERVICE_STOPPED);
    ReleaseSRWLockExclusive(&lock);
}
static DWORD WINAPI dispatch(void *unused) {
    SERVICE_TABLE_ENTRYW table[] = {{L"Kraka", main_service}, {NULL, NULL}};
    StartServiceCtrlDispatcherW(table);
    on_exit();
    return 0;
}
__declspec(dllexport) int service_begin(Notify start, Notify stop, Notify exit_cb) {
    on_start = start; on_stop = stop; on_exit = exit_cb;
    done = CreateEventW(NULL, TRUE, FALSE, NULL);
    if (!done) return 0;
    dispatcher = CreateThread(NULL, 0, dispatch, NULL, 0, NULL);
    if (!dispatcher) { CloseHandle(done); return 0; }

    return 1;
}
__declspec(dllexport) void service_ready(void) {
    AcquireSRWLockExclusive(&lock);
    if (state == SERVICE_START_PENDING) report(SERVICE_RUNNING);
    ReleaseSRWLockExclusive(&lock);
}
__declspec(dllexport) void service_end(DWORD error) { result = error; SetEvent(done); }

__declspec(dllexport) int service_finished(void) {
    if (!dispatcher) return 1;
    if (WaitForSingleObject(dispatcher, 0) != WAIT_OBJECT_0) return 0;
    CloseHandle(dispatcher);
    CloseHandle(done);
    dispatcher = NULL;
    return 1;
}
