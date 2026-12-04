// =============================================================
// プレイの録画（iPhone）
// ・映像（とマイクの声）は、iPhone 標準の画面録画の仕組み（ReplayKit の startCapture）で受け取り、動画ファイルに書く
// ・ゲームの音は ReplayKit では録れない（アプリ内ブラウザの音は別の処理で鳴っているため）。
//   なので、ゲーム側（main.js）で録音した音を stop のときに受け取り、映像と1本の動画にまとめる
// ・まとめたら、iPhone の共有メニュー（X・Instagram・LINE・ビデオを保存など）を出す。閉じたら stop の結果を返す
// ・ゲーム側からは window.Capacitor.nativePromise('ScreenRecord', 'start' / 'stop' / 'cancel', {...}) で呼ぶ
// =============================================================
import UIKit
import Capacitor
import ReplayKit
import AVFoundation

@objc(ScreenRecordPlugin)
public class ScreenRecordPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ScreenRecordPlugin"
    public let jsName = "ScreenRecord"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancel", returnType: CAPPluginReturnPromise)
    ]

    private let queue = DispatchQueue(label: "hookking.screenrecord")   // 書き込みはこの順番待ちの列で行う
    private var writer: AVAssetWriter?
    private var videoInput: AVAssetWriterInput?
    private var micInput: AVAssetWriterInput?
    private var useMic = false
    private var started = false            // 最初の映像が来て、書き始めたか
    private var videoURL: URL?

    private func tempURL(_ name: String) -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(name)
        try? FileManager.default.removeItem(at: url)
        return url
    }

    // 録画を始める。初回などは iPhone の確認（画面収録の許可）が出る。許可されたら成功を返す
    @objc func start(_ call: CAPPluginCall) {
        let mic = call.getBool("mic") ?? false
        DispatchQueue.main.async {
            let recorder = RPScreenRecorder.shared()
            if !recorder.isAvailable { call.reject("この端末では録画できません"); return }
            if recorder.isRecording { call.reject("すでに録画中です"); return }
            let url = self.tempURL("hookking-video.mov")
            do {
                let w = try AVAssetWriter(outputURL: url, fileType: .mov)
                self.queue.sync {
                    self.writer = w
                    self.videoInput = nil
                    self.micInput = nil
                    self.useMic = mic
                    self.started = false
                    self.videoURL = url
                }
            } catch {
                call.reject("録画の準備に失敗しました：\(error.localizedDescription)"); return
            }
            if mic {
                // マイクを使うと、iPhone の音の扱いが通話向けになり、スピーカーの音が小さく絞られる。
                // そうならないように、先に「動画撮影向け・スピーカーから出す・ほかの音と混ぜる」に指定しておく
                do {
                    try AVAudioSession.sharedInstance().setCategory(.playAndRecord, mode: .videoRecording,
                                                                    options: [.defaultToSpeaker, .mixWithOthers, .allowBluetoothA2DP])
                    try AVAudioSession.sharedInstance().setActive(true)
                } catch {
                    debugPrint("音の扱いを変えられませんでした \(error)")
                }
            }
            recorder.isMicrophoneEnabled = mic
            recorder.startCapture(handler: { [weak self] buffer, type, error in
                guard let self = self, error == nil, CMSampleBufferDataIsReady(buffer) else { return }
                self.queue.sync { self.append(buffer, type) }
            }, completionHandler: { error in
                DispatchQueue.main.async {
                    if let error = error { call.reject(error.localizedDescription) } else { call.resolve() }
                }
            })
        }
    }

    // 受け取った映像・マイクの音を書く（最初の映像が来たときに、その大きさで書き始める）
    private func append(_ buffer: CMSampleBuffer, _ type: RPSampleBufferType) {
        guard let w = writer else { return }
        if !started {
            guard type == .video, let px = CMSampleBufferGetImageBuffer(buffer) else { return }
            let vi = AVAssetWriterInput(mediaType: .video, outputSettings: [
                AVVideoCodecKey: AVVideoCodecType.h264,
                AVVideoWidthKey: CVPixelBufferGetWidth(px),
                AVVideoHeightKey: CVPixelBufferGetHeight(px)
            ])
            vi.expectsMediaDataInRealTime = true
            if w.canAdd(vi) { w.add(vi) }
            videoInput = vi
            if useMic {
                // マイクの声：AAC（モノラル）で書く
                let mi = AVAssetWriterInput(mediaType: .audio, outputSettings: [
                    AVFormatIDKey: kAudioFormatMPEG4AAC,
                    AVNumberOfChannelsKey: 1,
                    AVSampleRateKey: 44100,
                    AVEncoderBitRateKey: 64000
                ])
                mi.expectsMediaDataInRealTime = true
                if w.canAdd(mi) { w.add(mi); micInput = mi }
            }
            if !w.startWriting() { return }
            w.startSession(atSourceTime: CMSampleBufferGetPresentationTimeStamp(buffer))
            started = true
        }
        guard w.status == .writing else { return }
        switch type {
        case .video:
            if let vi = videoInput, vi.isReadyForMoreMediaData { vi.append(buffer) }
        case .audioMic:
            if let mi = micInput, mi.isReadyForMoreMediaData { mi.append(buffer) }
        default:
            break   // アプリの音（.audioApp）は使わない（アプリ内ブラウザの音は入らないため。ゲームの音は stop で受け取る）
        }
    }

    // 録画を止めて、映像を書き終える（終わったら done に動画ファイルを渡す。失敗したら nil と理由）
    private func finishVideo(_ done: @escaping (URL?, String?) -> Void) {
        RPScreenRecorder.shared().stopCapture { _ in
            self.queue.async {
                guard let w = self.writer, self.started, let url = self.videoURL else {
                    self.writer = nil
                    done(nil, "映像が録画されていません"); return
                }
                self.videoInput?.markAsFinished()
                self.micInput?.markAsFinished()
                w.finishWriting {
                    self.queue.async {
                        self.writer = nil
                        if w.status == .completed { done(url, nil) } else { done(nil, "映像の保存に失敗しました：\(w.error?.localizedDescription ?? "")") }
                    }
                }
            }
        }
    }

    // 録画を止める。audio：ゲーム側で録音したゲームの音（base64）。映像と1本にまとめて、共有メニューを出す
    @objc func stop(_ call: CAPPluginCall) {
        let audioB64 = call.getString("audio") ?? ""
        finishVideo { videoURL, err in
            guard let videoURL = videoURL else { DispatchQueue.main.async { call.reject(err ?? "録画に失敗しました") }; return }
            var audioURL: URL?
            if let data = Data(base64Encoded: audioB64), !data.isEmpty {
                let url = self.tempURL("hookking-game-audio.m4a")
                if (try? data.write(to: url)) != nil { audioURL = url }
            }
            self.compose(videoURL: videoURL, audioURL: audioURL) { outURL, err in
                DispatchQueue.main.async {
                    guard let outURL = outURL else { call.reject(err ?? "動画をまとめられませんでした"); return }
                    self.share(outURL, call)
                }
            }
        }
    }

    // 録画をやめる（動画は作らない）
    @objc func cancel(_ call: CAPPluginCall) {
        finishVideo { _, _ in DispatchQueue.main.async { call.resolve() } }
    }

    // 映像（＋マイクの声）と、ゲームの音を1本の動画（mp4）にまとめる。長さは映像に合わせる
    private func compose(videoURL: URL, audioURL: URL?, _ done: @escaping (URL?, String?) -> Void) {
        let comp = AVMutableComposition()
        let video = AVURLAsset(url: videoURL)
        let duration = video.duration
        do {
            guard let vt = video.tracks(withMediaType: .video).first,
                  let cvt = comp.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) else {
                done(nil, "映像がありません"); return
            }
            try cvt.insertTimeRange(CMTimeRange(start: .zero, duration: duration), of: vt, at: .zero)
            cvt.preferredTransform = vt.preferredTransform
            // マイクの声
            for at in video.tracks(withMediaType: .audio) {
                if let cat = comp.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) {
                    try cat.insertTimeRange(CMTimeRange(start: .zero, duration: CMTimeMinimum(duration, at.timeRange.duration)), of: at, at: .zero)
                }
            }
            // ゲームの音
            if let audioURL = audioURL {
                let audio = AVURLAsset(url: audioURL)
                if let at = audio.tracks(withMediaType: .audio).first,
                   let cat = comp.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) {
                    try cat.insertTimeRange(CMTimeRange(start: .zero, duration: CMTimeMinimum(duration, at.timeRange.duration)), of: at, at: .zero)
                }
            }
        } catch {
            done(nil, "動画をまとめられませんでした：\(error.localizedDescription)"); return
        }
        let outURL = tempURL("フック王_プレイ.mp4")
        guard let export = AVAssetExportSession(asset: comp, presetName: AVAssetExportPresetHighestQuality) else {
            done(nil, "動画を書き出せません"); return
        }
        export.outputURL = outURL
        export.outputFileType = .mp4
        export.shouldOptimizeForNetworkUse = true
        export.exportAsynchronously {
            if export.status == .completed { done(outURL, nil) } else { done(nil, "動画の書き出しに失敗しました：\(export.error?.localizedDescription ?? "")") }
        }
    }

    // 共有メニューを出す。閉じたら（共有しても・しなくても）結果を返す
    private func share(_ url: URL, _ call: CAPPluginCall) {
        guard let vc = bridge?.viewController else { call.reject("画面がありません"); return }
        let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        if let pop = sheet.popoverPresentationController {   // iPad：画面の中央から出す
            pop.sourceView = vc.view
            pop.sourceRect = CGRect(x: vc.view.bounds.midX, y: vc.view.bounds.midY, width: 0, height: 0)
            pop.permittedArrowDirections = []
        }
        sheet.completionWithItemsHandler = { activity, completed, _, _ in
            call.resolve(["shared": completed, "activity": activity?.rawValue ?? ""])
        }
        vc.present(sheet, animated: true)
    }
}

// アプリの画面（Capacitor の画面）に、上の録画の部品を登録する
class AppViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(ScreenRecordPlugin())
    }
}
