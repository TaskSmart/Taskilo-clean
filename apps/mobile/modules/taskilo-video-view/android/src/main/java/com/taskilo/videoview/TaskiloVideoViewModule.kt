package com.taskilo.videoview

import android.content.Context
import android.net.Uri
import android.view.View
import android.view.ViewGroup
import android.widget.MediaController
import android.widget.VideoView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.io.File
import java.util.Collections
import java.util.WeakHashMap

class TaskiloVideoViewModule : Module() {
  private val views = Collections.newSetFromMap(WeakHashMap<TaskiloVideoView, Boolean>())

  override fun definition() = ModuleDefinition {
    Name("TaskiloVideoView")
    OnActivityEntersBackground { views.forEach { it.pause() } }
    View(TaskiloVideoView::class) {
      Events("onLoadError")
      Prop("uri") { view: TaskiloVideoView, uri: String ->
        views.add(view)
        view.load(uri)
      }
      OnViewDestroys { view: TaskiloVideoView ->
        views.remove(view)
        view.release()
      }
    }
  }
}

class TaskiloVideoView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override val shouldUseAndroidLayout = true
  private val onLoadError by EventDispatcher()
  private val video = VideoView(context)
  private val controls = MediaController(context)
  private var uri: String? = null

  init {
    addView(video, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    controls.setAnchorView(video)
    video.setMediaController(controls)
    video.setOnPreparedListener {
      // Show the first frame and system controls; playback starts only on user action.
      video.seekTo(1)
      controls.show(0)
    }
    video.setOnErrorListener { _, _, _ ->
      onLoadError(emptyMap<String, Any>())
      true
    }
  }

  fun load(next: String) {
    if (uri == next) return
    uri = next
    video.stopPlayback()
    val parsed = Uri.parse(next)
    val file = parsed.path?.let { File(it) }
    if (parsed.scheme != "file" || !parsed.host.isNullOrEmpty() ||
      parsed.query != null || parsed.fragment != null || file == null || !file.isFile || !file.canRead()) {
      onLoadError(emptyMap<String, Any>())
      return
    }
    video.setVideoURI(parsed)
  }

  fun pause() { video.pause() }
  fun release() {
    controls.hide()
    video.stopPlayback()
  }

  override fun onWindowVisibilityChanged(visibility: Int) {
    super.onWindowVisibilityChanged(visibility)
    if (visibility != View.VISIBLE) video.pause()
  }

  override fun onDetachedFromWindow() {
    pause()
    controls.hide()
    super.onDetachedFromWindow()
  }
}
