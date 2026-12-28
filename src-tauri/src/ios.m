#import <UIKit/UIKit.h>
#import <LocalAuthentication/LocalAuthentication.h>
#import <Network/Network.h>
#import <arpa/inet.h>
#include <stdatomic.h>

// The app can be inactive even when WKWebView still reports visibility.
static _Atomic uint64_t generation;
static _Atomic bool foreground;
static BOOL verifying; // main queue only
static BOOL suspended;
static _Atomic uint64_t background;
static __weak UIAlertController *currentPrompt;
static __weak UIView *pilotView;

// The active Tauri WebView can live in a visible, non-key window. Present
// from that exact window, never an unrelated scene or authentication sheet.
void farm_bind_pilot_view(void *view) {
    NSCAssert(NSThread.isMainThread, @"UIKit requires the main thread");
    pilotView = (__bridge UIView *)view;
}

// UIKit state is authoritative when an authentication sheet goes away.
// A cached WillResignActive flag can outlive the system sheet.
static BOOL pilotWindowActive(UIWindow *window) {
    if (!window || !pilotView || pilotView.window != window || window.hidden ||
        window.alpha <= 0 || pilotView.hidden || !UIApplication.sharedApplication.protectedDataAvailable)
        return NO;
    return UIApplication.sharedApplication.applicationState == UIApplicationStateActive &&
        (!window.windowScene || window.windowScene.activationState == UISceneActivationStateForegroundActive);
}

static UIViewController *pilotPresenter(void) {
    UIWindow *window = pilotView.window;
    if (!pilotWindowActive(window)) return nil;
    UIViewController *root = window.rootViewController;
    if (!root || root.viewIfLoaded.window != window || root.presentedViewController ||
        root.isBeingDismissed || root.isBeingPresented) return nil;
    return root;
}

static nw_path_monitor_t pathMonitor;
static _Atomic bool cellularPath;
bool farm_cellular_path(void) { return cellularPath; }

void farm_watch_ios(void (*notify)(bool), void (*pathChanged)(void)) {
    // Wi-Fi to cellular can leave navigator.onLine true throughout. Ignore
    // cost/DNS changes on the same interface, but invalidate any old consent
    // before asking the WebView to negotiate a new read-only connection.
    __block int previous = -1;
    pathMonitor = nw_path_monitor_create();
    nw_path_monitor_set_queue(pathMonitor, dispatch_get_main_queue());
    nw_path_monitor_set_update_handler(pathMonitor, ^(nw_path_t path) {
        int next = nw_path_get_status(path) != nw_path_status_satisfied ? 0 :
            nw_path_uses_interface_type(path, nw_interface_type_wifi) ? 1 :
            nw_path_uses_interface_type(path, nw_interface_type_cellular) ? 2 : 3;
        cellularPath = next == 2;
        int prior = previous;
        previous = next;
        if (prior < 0 || next == prior) return;
        atomic_fetch_add(&generation, 1);
        atomic_fetch_add(&background, 1);
        [currentPrompt dismissViewControllerAnimated:NO completion:nil];
        pathChanged();
    });
    nw_path_monitor_start(pathMonitor);
    NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
    foreground = UIApplication.sharedApplication.applicationState == UIApplicationStateActive;
    void (^deactivate)(NSNotification *) = ^(NSNotification *note) {
        if ([note.object isKindOfClass:UIScene.class] && note.object != pilotView.window.windowScene) return;
        if (atomic_exchange(&foreground, false)) atomic_fetch_add(&generation, 1);
        // Any existing input is invalidated. During system authentication
        // retain only the preview unless the app actually backgrounds.
        if (!verifying && !suspended) {
            suspended = YES;
            notify(false);
        }
        [currentPrompt dismissViewControllerAnimated:NO completion:nil];
    };
    void (^invalidate)(NSNotification *) = ^(NSNotification *note) {
        if ([note.object isKindOfClass:UIScene.class] && note.object != pilotView.window.windowScene) return;
        atomic_fetch_add(&background, 1);
        deactivate(note);
        if (!suspended) {
            suspended = YES;
            notify(false);
        }
    };
    void (^activate)(NSNotification *) = ^(NSNotification *note) {
        if ([note.object isKindOfClass:UIScene.class] && note.object != pilotView.window.windowScene) return;
        if (pilotView.window && !pilotWindowActive(pilotView.window)) return;
        foreground = true;
        if (suspended) {
            suspended = NO;
            notify(true);
        }
    };
    for (NSString *name in @[UIApplicationWillResignActiveNotification, UISceneWillDeactivateNotification])
        [center addObserverForName:name object:nil queue:nil usingBlock:deactivate];
    for (NSString *name in @[UIApplicationDidEnterBackgroundNotification, UISceneDidEnterBackgroundNotification,
                             UIApplicationProtectedDataWillBecomeUnavailable])
        [center addObserverForName:name object:nil queue:nil usingBlock:invalidate];
    for (NSString *name in @[UIApplicationDidBecomeActiveNotification, UISceneDidActivateNotification,
                             UIApplicationProtectedDataDidBecomeAvailable])
        [center addObserverForName:name object:nil queue:nil usingBlock:activate];
}

uint64_t farm_pilot_epoch(void) { return generation; }
bool farm_foreground(void) { return foreground; }

// System authentication can temporarily resign active. It is separate from
// consent to a session and never installs a permit or releases an input.
int farm_verify_owner(const char *short_id) {
    @autoreleasepool {
        __block uint64_t start = 0;
        __block UIWindow *window;
        dispatch_sync(dispatch_get_main_queue(), ^{
            if (verifying || suspended || !pilotWindowActive(pilotView.window)) return;
            window = pilotView.window;
            start = background;
            verifying = YES;
        });
        if (!window) return -1;
        LAContext *context = [LAContext new];
        BOOL zh = [NSLocale.preferredLanguages.firstObject hasPrefix:@"zh"];
        NSString *reason = [NSString stringWithFormat:zh ? @"验证机主身份，准备接管 Microduck #%s" : @"Verify the owner for control of Microduck #%s", short_id];
        dispatch_semaphore_t done = dispatch_semaphore_create(0);
        __block BOOL approved = NO;
        [context evaluatePolicy:LAPolicyDeviceOwnerAuthentication localizedReason:reason reply:^(BOOL success, NSError *err) {
            approved = success && !err;
            dispatch_semaphore_signal(done);
        }];
        long timeout = dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, 40*NSEC_PER_SEC));
        [context invalidate];
        // LAContext can reply before UIKit has reactivated the window, or
        // just before resign-active arrives. Wait off the main thread. Only
        // start the short one-use owner check after a stable active interval.
        __block int result = timeout ? -3 : approved ? 0 : -5;
        __block NSTimeInterval activeSince = 0;
        __block uint64_t activeEpoch = 0;
        NSTimeInterval deadline = NSProcessInfo.processInfo.systemUptime + 10;
        while (!result) {
            dispatch_sync(dispatch_get_main_queue(), ^{
                NSTimeInterval now = NSProcessInfo.processInfo.systemUptime;
                if (start != background || suspended || pilotView.window != window) {
                    result = -6;
                } else if (now >= deadline) {
                    result = -7;
                } else if (!pilotWindowActive(window)) {
                    activeSince = 0;
                } else if (activeSince == 0 || activeEpoch != generation) {
                    activeEpoch = generation;
                    activeSince = now;
                } else if (now - activeSince >= 0.35) {
                    foreground = true;
                    result = 1;
                }
            });
            if (!result) [NSThread sleepForTimeInterval:0.05];
        }
        dispatch_sync(dispatch_get_main_queue(), ^{
            verifying = NO;
            if (start != background || suspended || pilotView.window != window) result = -6;
            if (result == 1 && (activeEpoch != generation || !pilotWindowActive(window))) result = -7;
        });
        return result;
    }
}

int farm_confirm_pilot(const char *short_id, int scope, int quick) {
    @autoreleasepool {
        if (scope != 3 || quick) return 0;
        if (!foreground) return -8;
        uint64_t start = generation;
        NSString *duck = [NSString stringWithUTF8String:short_id];
        __block BOOL approved = NO;
        __block UIAlertController *alert;
        dispatch_semaphore_t done = dispatch_semaphore_create(0);
        // Allow UIKit to finish restoring the app after Face ID. Never wait
        // across a lock, a background transition, or a changed session epoch.
        for (int i = 0; i < 30 && foreground && generation == start; i++) {
            dispatch_sync(dispatch_get_main_queue(), ^{
                UIWindow *window = pilotView.window;
                UIViewController *root = pilotPresenter();
                if (!root || !foreground || generation != start) return;
                BOOL zh = [NSLocale.preferredLanguages.firstObject hasPrefix:@"zh"];
                NSString *title = [NSString stringWithFormat:zh ? @"现场接管 Microduck #%@？" : @"Take on-site control of Microduck #%@?", duck];
                NSString *message = zh ? @"我本人在现场，已确认支撑、净空和独立保护。允许全行程行走、转向、头部和手柄动作，包括起坐、翻滚、踢球和装死。卸力和关机需另行确认。空闲两分钟释放。停止仅释放输入。"
                  : @"I am on site with support, clear space and an independent stop. Allow full walking, turning, head and gamepad actions including sit, roll, kicks and play dead. Torque release and shutdown require separate confirmation. Two minutes idle ends control. Stop only releases input.";
                alert = [UIAlertController alertControllerWithTitle:title message:message preferredStyle:UIAlertControllerStyleAlert];
                currentPrompt = alert;
                [alert addAction:[UIAlertAction actionWithTitle:zh ? @"取消" : @"Cancel" style:UIAlertActionStyleCancel handler:^(UIAlertAction *__unused action) { dispatch_semaphore_signal(done); }]];
                [alert addAction:[UIAlertAction actionWithTitle:zh ? @"确认接管" : @"Confirm control" style:UIAlertActionStyleDefault handler:^(UIAlertAction *__unused action) {
                    approved = foreground && start == generation && pilotWindowActive(window);
                    dispatch_semaphore_signal(done);
                }]];
                [root presentViewController:alert animated:YES completion:nil];
            });
            if (alert) break;
            [NSThread sleepForTimeInterval:0.05];
        }
        if (!alert) return foreground && generation == start ? -2 : -8;
        for (int i=0; i<300 && foreground && generation == start; i++) {
            if (!dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, 100*NSEC_PER_MSEC))) return approved && foreground && start == generation ? 1 : -4;
        }
        dispatch_async(dispatch_get_main_queue(), ^{ [alert dismissViewControllerAnimated:NO completion:nil]; });
        return foreground && generation == start ? -3 : -8;
    }
}
