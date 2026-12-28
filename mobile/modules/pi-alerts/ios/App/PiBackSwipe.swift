import UIKit

/// The swipe from the left edge that goes back. The web view's own one refuses pages that a script opened a moment after the
/// tap, which is how Pi opens all of its pages; so this one asks the page to go back.
final class PiBackSwipe: NSObject, UIGestureRecognizerDelegate {
  private static let edge: CGFloat = 24
  private let onBack: () -> Void
  private weak var window: UIWindow?

  init(onBack: @escaping () -> Void) { self.onBack = onBack }

  @MainActor func attach() {
    let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
    guard window == nil, let window = scene?.keyWindow ?? scene?.windows.first else { return }
    // Not `UIScreenEdgePanGestureRecognizer`: it needs a mark that only a real screen's touches carry, so no test could swipe.
    let drag = UIPanGestureRecognizer(target: self, action: #selector(swiped))
    drag.maximumNumberOfTouches = 1
    drag.delegate = self
    window.addGestureRecognizer(drag)
    self.window = window
  }

  @objc private func swiped(_ drag: UIPanGestureRecognizer) {
    guard drag.state == .ended, let view = drag.view else { return }
    let (moved, speed) = (drag.translation(in: view).x, drag.velocity(in: view).x)
    if speed > 500 || (moved > view.bounds.width / 3 && speed > -100) { onBack() }
  }

  func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
    guard let drag = recognizer as? UIPanGestureRecognizer, let view = drag.view else { return false }
    let moved = drag.translation(in: view)
    return drag.location(in: view).x - moved.x <= Self.edge && moved.x > abs(moved.y)
  }

  func gestureRecognizer(_: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith _: UIGestureRecognizer) -> Bool { true }
}
