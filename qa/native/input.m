#import <Cocoa/Cocoa.h>

void qa_send(int phase, double x, double y) {
    dispatch_async(dispatch_get_main_queue(), ^{
        NSWindow *w = NSApp.keyWindow ?: NSApp.mainWindow;
        if (!w) return;
        NSView *view = w.contentView;
        NSPoint local = NSMakePoint(x, view.isFlipped ? y : NSHeight(view.bounds) - y);
        NSEventType types[] = {NSEventTypeMouseMoved, NSEventTypeLeftMouseDown,
                               NSEventTypeLeftMouseDragged, NSEventTypeLeftMouseUp};
        NSEvent *event = [NSEvent mouseEventWithType:types[phase]
                           location:[view convertPoint:local toView:nil]
                           modifierFlags:0 timestamp:NSProcessInfo.processInfo.systemUptime
                           windowNumber:w.windowNumber context:nil eventNumber:0
                           clickCount:phase == 1 || phase == 3 ? 1 : 0 pressure:phase == 3 ? 0 : 1];
        [NSApp postEvent:event atStart:NO];
    });
}
