#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN
// Only registered controls in the currently presented Mygent scene.
FOUNDATION_EXPORT NSDictionary<NSString *, id> *MGWDAStatus(BOOL passed, NSInteger matches);
FOUNDATION_EXPORT NSString *MGWDAAttribute(NSString *value);
NS_ASSUME_NONNULL_END
