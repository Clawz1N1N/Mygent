#import "MygentWDA.h"
#import "FBCommandStatus.h"
#import "NSString+FBXMLSafeString.h"

NSDictionary<NSString *, id> *MGWDAStatus(BOOL passed, NSInteger matches) {
    FBCommandStatus *status;
    if (passed) {
        status = [FBCommandStatus okWithValue:@YES];
    } else if (matches == 0) {
        status = [FBCommandStatus noSuchElementErrorWithMessage:@"No visible match." traceback:nil];
    } else {
        NSString *message = matches > 1 ? @"Ambiguous identifier." : @"Unexpected control state.";
        status = [FBCommandStatus invalidElementStateErrorWithMessage:message traceback:nil];
    }
    id value = status.hasError
        ? @{@"error": status.error ?: @"unknown error", @"message": status.message ?: @""}
        : status.value;
    return @{@"status": @(status.statusCode), @"value": value ?: NSNull.null};
}

NSString *MGWDAAttribute(NSString *value) {
    NSString *clean = [value fb_xmlSafeStringWithReplacement:@""];
    for (NSArray<NSString *> *pair in @[@[@"&", @"&amp;"], @[@"<", @"&lt;"],
                                         @[@">", @"&gt;"], @[@"\"", @"&quot;"]]) {
        clean = [clean stringByReplacingOccurrencesOfString:pair.firstObject withString:pair.lastObject];
    }
    return clean;
}
