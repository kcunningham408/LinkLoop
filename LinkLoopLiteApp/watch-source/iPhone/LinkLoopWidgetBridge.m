#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE(LinkLoopWidgetBridge, NSObject)

RCT_EXTERN_METHOD(connectPairedWatch:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(pushGlucose:(nonnull NSNumber *)value
                  trend:(nonnull NSString *)trend
                  timestamp:(nonnull NSNumber *)timestamp
                  avg:(nonnull NSNumber *)avg
                  source:(nonnull NSString *)source
                  viewingName:(nonnull NSString *)viewingName
                  lowThreshold:(nonnull NSNumber *)lowThreshold
                  highThreshold:(nonnull NSNumber *)highThreshold
                  resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(pushGlucoseToWatch:(nonnull NSNumber *)value
                  trend:(nonnull NSString *)trend
                  timestamp:(nonnull NSNumber *)timestamp
                  resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(pushPump:(nonnull NSString *)payload
                  resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(clearPump:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(clearWatch:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(pushDetail:(nonnull NSString *)readings
                  pump:(nonnull NSString *)pump
                  resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(reloadTimelines:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(getPendingSiriReadings:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(startLiveActivity:(nonnull NSString *)warriorName
                  glucose:(nonnull NSNumber *)glucose
                  trend:(nonnull NSString *)trend
                  avg:(nonnull NSNumber *)avg
                  resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(updateLiveActivity:(nonnull NSString *)activityId
                  glucose:(nonnull NSNumber *)glucose
                  trend:(nonnull NSString *)trend
                  avg:(nonnull NSNumber *)avg
                  resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(endLiveActivity:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)

@end
