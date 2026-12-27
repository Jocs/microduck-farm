#import <AppKit/AppKit.h>
#import <LocalAuthentication/LocalAuthentication.h>
#include <stdatomic.h>

// Registered once on the app's main thread. Notifications can only invalidate
// approvals. The counter is also checked when returning from a native prompt.
static _Atomic uint64_t pilotEpoch;
// The display can wake before the user unlocks. Track the reasons separately
// so a background refresh cannot refill the pairing cache during the lock.
typedef void (*SessionEvent)(uint8_t, bool);
static void observePair(NSNotificationCenter *center, NSString *pause, NSString *resume,
                        uint8_t reason, SessionEvent session) {
    [center addObserverForName:pause object:nil queue:nil usingBlock:^(NSNotification *note) {
        (void)note;
        atomic_fetch_add(&pilotEpoch, 1);
        session(reason, true);
    }];
    [center addObserverForName:resume object:nil queue:nil usingBlock:^(NSNotification *note) {
        (void)note;
        session(reason, false);
    }];
}

void farm_watch_pilot(SessionEvent session) {
    NSNotificationCenter *center = NSWorkspace.sharedWorkspace.notificationCenter;
    observePair(center, NSWorkspaceWillSleepNotification, NSWorkspaceDidWakeNotification, 1, session);
    observePair(center, NSWorkspaceScreensDidSleepNotification, NSWorkspaceScreensDidWakeNotification, 2, session);
    observePair(center, NSWorkspaceSessionDidResignActiveNotification, NSWorkspaceSessionDidBecomeActiveNotification, 4, session);
    observePair(NSDistributedNotificationCenter.defaultCenter, @"com.apple.screenIsLocked",
                @"com.apple.screenIsUnlocked", 8, session);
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
        NSString *safety = chinese
            ? @"我本人在现场，能看到这只鸭，已确认支撑和周围安全，独立保护可用。停止仅释放输入。"
            : @"I am on site and can see this duck. Support and surroundings are safe. An independent stop is ready. Stop only releases input.";
        NSString *limits = scope
            ? (chinese ? @"行走和转向全行程，空闲 2 分钟释放。"
                       : @"Full walking and turning range. Released after 2 min idle.")
            : (chinese ? @"行程限制为 25%，每次最长 2 分钟。"
                       : @"25% travel, 2 min per session.");
        if (scope == 2 || scope == 3) {
            NSString *kicks = scope == 3
                ? (chinese ? @"左脚踢、右脚踢" : @"left and right kicks")
                : (chinese ? @"右脚踢" : @"right kick");
            NSString *actions = chinese
                ? @"可捡物、翻滚、%@、起坐和装死。卸力和关机需另行确认。"
                : @" Pickup, roll, %@, sit/stand and play dead. Torque release and shutdown require confirmation.";
            limits = [limits stringByAppendingFormat:actions, kicks];
        }
        NSString *title = [NSString stringWithFormat:(chinese
            ? @"现场接管 Microduck #%@？" : @"Take on-site control of Microduck #%@?"), duck];
        NSString *details = [NSString stringWithFormat:@"%@ %@", safety, limits];
        __block BOOL approved = NO;
        if (quick) {
            dispatch_sync(dispatch_get_main_queue(), ^{
                if (!NSApp.active || !NSApp.keyWindow) return;
                NSAlert *alert = [NSAlert new];
                alert.messageText = title;
                alert.informativeText = details;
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
        NSString *recheck = chinese
            ? @"5 分钟内再次接管同一只鸭只需逐次确认。"
            : @"For 5 min, confirm each new session for this duck.";
        NSString *reason = [NSString stringWithFormat:@"%@ %@ %@", title, details, recheck];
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
