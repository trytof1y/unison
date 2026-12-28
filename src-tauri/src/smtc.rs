//! Native Windows System Media Transport Controls (SMTC) via WinRT MediaPlayer.
//! Powers Windows 10/11 volume flyout, lock-screen media card, and headset media keys.

#[cfg(windows)]
mod imp {
    use std::sync::mpsc::{self, Sender};
    use std::thread;
    use std::time::Duration;
    use tauri::{AppHandle, Emitter};
    use windows::core::HSTRING;
    use windows::Foundation::{TimeSpan, TypedEventHandler, Uri};
    use windows::Media::Playback::MediaPlayer;
    use windows::Media::{
        MediaPlaybackStatus, MediaPlaybackType, SystemMediaTransportControls,
        SystemMediaTransportControlsButton, SystemMediaTransportControlsButtonPressedEventArgs,
        SystemMediaTransportControlsTimelineProperties,
    };
    use windows::Storage::Streams::RandomAccessStreamReference;
    use windows::Win32::System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED};

    #[derive(Debug, Clone)]
    pub struct SmtcUpdate {
        pub title: String,
        pub artist: String,
        pub album: String,
        pub artwork_url: Option<String>,
        pub is_playing: bool,
        pub position_ms: u64,
        pub duration_ms: u64,
        pub has_track: bool,
    }

    #[derive(Clone)]
    pub struct SmtcHandle {
        tx: Sender<SmtcUpdate>,
    }

    impl SmtcHandle {
        pub fn spawn(app: AppHandle) -> Self {
            let (tx, rx) = mpsc::channel::<SmtcUpdate>();
            thread::spawn(move || unsafe {
                let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
                let Ok(player) = MediaPlayer::new() else {
                    return;
                };
                if let Ok(cm) = player.CommandManager() {
                    let _ = cm.SetIsEnabled(false);
                }
                let Ok(smtc) = player.SystemMediaTransportControls() else {
                    return;
                };
                let _ = smtc.SetIsEnabled(true);
                let _ = smtc.SetIsPlayEnabled(true);
                let _ = smtc.SetIsPauseEnabled(true);
                let _ = smtc.SetIsNextEnabled(true);
                let _ = smtc.SetIsPreviousEnabled(true);
                let _ = smtc.SetIsStopEnabled(true);
                let _ = smtc.SetPlaybackStatus(MediaPlaybackStatus::Closed);

                let app_for_btn = app.clone();
                let handler = TypedEventHandler::<
                    SystemMediaTransportControls,
                    SystemMediaTransportControlsButtonPressedEventArgs,
                >::new(move |_sender, args| {
                    if let Some(a) = args.as_ref() {
                        if let Ok(btn) = a.Button() {
                            let action = match btn {
                                SystemMediaTransportControlsButton::Play => Some("play"),
                                SystemMediaTransportControlsButton::Pause => Some("pause"),
                                SystemMediaTransportControlsButton::Next => Some("next"),
                                SystemMediaTransportControlsButton::Previous => Some("prev"),
                                SystemMediaTransportControlsButton::Stop => Some("pause"),
                                _ => None,
                            };
                            if let Some(act) = action {
                                let _ = app_for_btn.emit("unison-media-action", act);
                            }
                        }
                    }
                    Ok(())
                });
                let _ = smtc.ButtonPressed(&handler);

                let mut last_art = String::new();
                while let Ok(upd) = rx.recv() {
                    if !upd.has_track {
                        let _ = smtc.SetPlaybackStatus(MediaPlaybackStatus::Closed);
                        continue;
                    }
                    let _ = smtc.SetPlaybackStatus(if upd.is_playing {
                        MediaPlaybackStatus::Playing
                    } else {
                        MediaPlaybackStatus::Paused
                    });

                    if let Ok(updater) = smtc.DisplayUpdater() {
                        let _ = updater.SetType(MediaPlaybackType::Music);
                        if let Ok(music) = updater.MusicProperties() {
                            let _ = music.SetTitle(&HSTRING::from(upd.title.as_str()));
                            let _ = music.SetArtist(&HSTRING::from(upd.artist.as_str()));
                            let _ = music.SetAlbumTitle(&HSTRING::from(upd.album.as_str()));
                        }
                        let art = upd.artwork_url.unwrap_or_default();
                        if art != last_art {
                            last_art = art.clone();
                            if art.starts_with("http://") || art.starts_with("https://") {
                                if let Ok(uri) = Uri::CreateUri(&HSTRING::from(art.as_str())) {
                                    if let Ok(thumb) = RandomAccessStreamReference::CreateFromUri(&uri) {
                                        let _ = updater.SetThumbnail(&thumb);
                                    }
                                }
                            }
                        }
                        let _ = updater.Update();
                    }

                    if upd.duration_ms > 0 {
                        if let Ok(tl) = SystemMediaTransportControlsTimelineProperties::new() {
                            let _ = tl.SetStartTime(TimeSpan::from(Duration::from_millis(0)));
                            let _ = tl.SetMinSeekTime(TimeSpan::from(Duration::from_millis(0)));
                            let _ = tl.SetEndTime(TimeSpan::from(Duration::from_millis(upd.duration_ms)));
                            let _ = tl.SetMaxSeekTime(TimeSpan::from(Duration::from_millis(upd.duration_ms)));
                            let _ = tl.SetPosition(TimeSpan::from(Duration::from_millis(
                                upd.position_ms.min(upd.duration_ms),
                            )));
                            let _ = smtc.UpdateTimelineProperties(&tl);
                        }
                    }
                }
            });
            Self { tx }
        }

        pub fn update(&self, upd: SmtcUpdate) {
            let _ = self.tx.send(upd);
        }
    }
}

#[cfg(windows)]
pub use imp::{SmtcHandle, SmtcUpdate};

#[cfg(not(windows))]
#[derive(Debug, Clone)]
pub struct SmtcUpdate {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub artwork_url: Option<String>,
    pub is_playing: bool,
    pub position_ms: u64,
    pub duration_ms: u64,
    pub has_track: bool,
}

#[cfg(not(windows))]
#[derive(Clone)]
pub struct SmtcHandle;

#[cfg(not(windows))]
impl SmtcHandle {
    pub fn spawn(_app: tauri::AppHandle) -> Self {
        Self
    }
    pub fn update(&self, _upd: SmtcUpdate) {}
}
