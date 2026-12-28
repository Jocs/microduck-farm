#import <Foundation/Foundation.h>
#import <arpa/inet.h>

// Use Bonjour through Foundation. Direct multicast sockets require an extra
// entitlement on iOS. Discovery hints alone never authorize a connection.
@interface FarmBrowser : NSObject <NSNetServiceBrowserDelegate, NSNetServiceDelegate>
@property(nonatomic,strong) NSMutableArray<NSNetService *> *services;
@property(nonatomic,strong) NSMutableArray *rows;
@end
@implementation FarmBrowser
- (void)netServiceBrowser:(NSNetServiceBrowser *)browser didFindService:(NSNetService *)service moreComing:(BOOL)more {
    if (_services.count >= 32) return;
    [_services addObject:service];
    service.delegate = self;
    [service resolveWithTimeout:2.5];
}
- (void)netServiceDidResolveAddress:(NSNetService *)service {
    if (service.port != 47631 || !service.TXTRecordData) return;
    NSDictionary *txt = [NSNetService dictionaryFromTXTRecordData:service.TXTRecordData];
    if (![txt[@"id"] isKindOfClass:NSData.class]) return;
    NSString *identity = [[NSString alloc] initWithData:txt[@"id"] encoding:NSUTF8StringEncoding];
    if (identity.length != 32) return;
    NSMutableData *pem = [NSMutableData data];
    for (int i=0; i<8; i++) {
        NSData *part = txt[[NSString stringWithFormat:@"ca%d",i]];
        if (![part isKindOfClass:NSData.class]) break;
        [pem appendData:part];
    }
    NSString *root = [[NSString alloc] initWithData:pem encoding:NSUTF8StringEncoding];
    for (NSData *addr in service.addresses) {
        if (addr.length < sizeof(struct sockaddr_in)) continue;
        const struct sockaddr_in *v = addr.bytes;
        char ip[INET_ADDRSTRLEN];
        if (v->sin_family == AF_INET && inet_ntop(AF_INET, &v->sin_addr, ip, sizeof ip))
            [_rows addObject:@{@"id":identity,@"root":root ?: @"", @"ip":@(ip)}];
    }
}
@end

size_t farm_find_devices(uint8_t *out, size_t cap) {
    @autoreleasepool {
        __block NSNetServiceBrowser *browser;
        __block FarmBrowser *delegate;
        dispatch_sync(dispatch_get_main_queue(), ^{
            delegate = [FarmBrowser new];
            delegate.services = [NSMutableArray array];
            delegate.rows = [NSMutableArray array];
            browser = [NSNetServiceBrowser new];
            browser.delegate = delegate;
            [browser searchForServicesOfType:@"_duckfarm._tcp." inDomain:@"local."];
        });
        [NSThread sleepForTimeInterval:3];
        __block NSData *data;
        dispatch_sync(dispatch_get_main_queue(), ^{
            [browser stop];
            for (NSNetService *service in delegate.services) [service stop];
            data = [NSJSONSerialization dataWithJSONObject:delegate.rows options:0 error:nil];
        });
        if (!data || data.length > cap) return 0;
        memcpy(out, data.bytes, data.length);
        return data.length;
    }
}
