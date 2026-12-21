import AVKit
import ExpoModulesCore

public final class TaskiloVideoViewModule: Module {
  public func definition() -> ModuleDefinition {
    Name("TaskiloVideoView")
    View(TaskiloVideoView.self) {
      Events("onLoadError")
      Prop("uri") { (view: TaskiloVideoView, uri: String) in view.load(uri) }
    }
  }
}

final class TaskiloVideoView: ExpoView {
  let onLoadError = EventDispatcher()
  private let controller = AVPlayerViewController()
  private var uri: String?
  private var playback: AVPlayer?
  private var itemObservation: NSKeyValueObservation?
  private var backgroundObserver: NSObjectProtocol?

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    controller.showsPlaybackControls = true
    controller.allowsPictureInPicturePlayback = false
    addSubview(controller.view)
    backgroundObserver = NotificationCenter.default.addObserver(
      forName: UIApplication.willResignActiveNotification, object: nil, queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated { self?.controller.player?.pause() }
    }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    controller.view.frame = bounds
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil {
      controller.player?.pause()
      controller.willMove(toParent: nil)
      controller.removeFromParent()
    } else if controller.parent == nil {
      var responder: UIResponder? = next
      while let current = responder {
        if let parent = current as? UIViewController {
          parent.addChild(controller)
          controller.didMove(toParent: parent)
          break
        }
        responder = current.next
      }
    }
  }

  func load(_ next: String) {
    guard next != uri else { return }
    uri = next
    controller.player?.pause()
    itemObservation = nil
    controller.player = nil
    playback = nil
    guard let url = URL(string: next), url.isFileURL,
      url.host == nil || url.host?.isEmpty == true,
      url.query == nil, url.fragment == nil,
      FileManager.default.isReadableFile(atPath: url.path) else {
      onLoadError([:])
      return
    }
    let item = AVPlayerItem(url: url)
    itemObservation = item.observe(\.status, options: [.new]) { [weak self] item, _ in
      if item.status == .failed {
        DispatchQueue.main.async { [weak self] in self?.onLoadError([:]) }
      }
    }
    playback = AVPlayer(playerItem: item)
    controller.player = playback
  }

  deinit {
    playback?.pause()
    if let observer = backgroundObserver { NotificationCenter.default.removeObserver(observer) }
  }
}
