#import <AppKit/AppKit.h>
#import <LocalAuthentication/LocalAuthentication.h>
#include <stdatomic.h>

// Registered once on the app's main thread. Notifications can only invalidate
// approvals. The counter is also checked when returning from a native prompt.
static _Atomic uint64_t pilotEpoch;
void farm_watch_pilot(void) {
    void (^invalidate)(NSNotification *) = ^(NSNotification *note) {
        (void)note;
        atomic_fetch_add(&pilotEpoch, 1);
    };
    NSNotificationCenter *center = NSWorkspace.sharedWorkspace.notificationCenter;
    for (NSString *name in @[NSWorkspaceWillSleepNotification,
                            NSWorkspaceScreensDidSleepNotification,
                            NSWorkspaceSessionDidResignActiveNotification]) {
        [center addObserverForName:name object:nil queue:nil usingBlock:invalidate];
    }
    [NSDistributedNotificationCenter.defaultCenter addObserverForName:@"com.apple.screenIsLocked"
                 object:nil queue:nil usingBlock:invalidate];
}

uint64_t farm_pilot_epoch(void) {
    return atomic_load(&pilotEpoch);
}

// Called on a blocking worker. The WebView cannot provide a decision or supply
// prompt text. Every claim requires an explicit action on a native surface.
int farm_confirm_pilot(const char *short_id, int scope, int quick) {
    @autoreleasepool {
        NSString *duck = [NSString stringWithUTF8String:short_id];
        BOOL chinese = [NSLocale.preferredLanguages.firstObject hasPrefix:@"zh"];
        NSString *limits = scope
            ? (chinese ? @"行走和转向为原装全行程。连续操作不限时，空闲 2 分钟释放。"
                       : @"Full walking and turning range. Control ends after 2 minutes of inactivity.")
            : (chinese ? @"旧版 Bridge 限制行程为 25%，每次最长 2 分钟。"
                       : @"Older Bridge limits travel to 25% and each session to 2 minutes.");
        if (scope == 2) {
            limits = [limits stringByAppendingString:(chinese
                ? @" 此次手柄可捡物、翻滚、右踢、起坐和装死。确认后可卸力或关机。"
                : @" Includes pickup, roll, right kick, sit/stand and play dead. Torque release and shutdown require confirmation.")];
        }
        NSString *title = [NSString stringWithFormat:(chinese
            ? @"现场接管 Microduck #%@？" : @"Take on-site control of Microduck #%@?"), duck];
        __block BOOL approved = NO;
        if (quick) {
            dispatch_sync(dispatch_get_main_queue(), ^{
                if (!NSApp.active || !NSApp.keyWindow) return;
                NSAlert *alert = [NSAlert new];
                alert.messageText = title;
                alert.informativeText = [limits stringByAppendingString:(chinese
                    ? @"\n请确认你在现场，能看到这只鸭，且独立保护可用。"
                    : @"\nConfirm you can see this duck on site and have an independent stop ready.")];
                NSButton *cancel = [alert addButtonWithTitle:chinese ? @"取消" : @"Cancel"];
                NSButton *take = [alert addButtonWithTitle:chinese ? @"确认接管" : @"Confirm control"];
                cancel.keyEquivalent = @"\r";
                take.keyEquivalent = @"";
                approved = [alert runModal] == NSAlertSecondButtonReturn && NSApp.active;
            });
            return approved;
        }

        LAContext *context = [LAContext new];
        context.touchIDAuthenticationAllowableReuseDuration = 0;
        if (![context canEvaluatePolicy:LAPolicyDeviceOwnerAuthentication error:nil]) return 0;
        NSString *scope = chinese
            ? @"5 分钟内再次接管同一只鸭只需逐次确认。"
            : @"For 5 minutes, each new session on this duck needs only a confirmation.";
        NSString *reason = [NSString stringWithFormat:@"%@ %@ %@", title, limits, scope];
        dispatch_semaphore_t done = dispatch_semaphore_create(0);
        [context evaluatePolicy:LAPolicyDeviceOwnerAuthentication
                localizedReason:reason
                          reply:^(BOOL success, NSError *error) {
            approved = success && error == nil;
            dispatch_semaphore_signal(done);
        }];
        long timeout = dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, 45 * NSEC_PER_SEC));
        [context invalidate];
        return timeout == 0 && approved;
    }
}
