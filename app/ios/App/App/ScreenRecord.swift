// =============================================================
// プレイの録画（iPhone）
// ・iPhone 標準の画面録画の仕組み（ReplayKit）をそのまま使う
// ・ゲームの音は必ず入る。マイクの音は設定で選ぶ（mic: true のとき）
// ・止めると、Apple 標準のプレビュー画面を出す（そこから共有・保存・切り取りができる）
// ・ゲーム側（main.js）からは window.Capacitor.nativePromise('ScreenRecord', 'start' / 'stop', {...}) で呼ぶ
// =============================================================
import UIKit
import Capacitor
import ReplayKit

@objc(ScreenRecordPlugin)
public class ScreenRecordPlugin: CAPPlugin, CAPBridgedPlugin, RPPreviewViewControllerDelegate {
    public let identifier = "ScreenRecordPlugin"
    public let jsName = "ScreenRecord"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise)
    ]

    // 録画を始める。初回などは iPhone の確認（画面収録の許可）が出る。許可されたら成功を返す
    @objc func start(_ call: CAPPluginCall) {
        let mic = call.getBool("mic") ?? false
        DispatchQueue.main.async {
            let recorder = RPScreenRecorder.shared()
            if !recorder.isAvailable { call.reject("この端末では録画できません"); return }
            if recorder.isRecording { call.resolve(); return }
            recorder.isMicrophoneEnabled = mic
            recorder.startRecording { error in
                if let error = error { call.reject(error.localizedDescription) } else { call.resolve() }
            }
        }
    }

    // 録画を止めて、プレビュー画面を出す（shown：出したか）
    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let recorder = RPScreenRecorder.shared()
            if !recorder.isRecording { call.resolve(["shown": false]); return }
            recorder.stopRecording { preview, error in
                DispatchQueue.main.async {
                    if let error = error { call.reject(error.localizedDescription); return }
                    guard let preview = preview, let vc = self.bridge?.viewController else {
                        call.resolve(["shown": false]); return
                    }
                    preview.previewControllerDelegate = self
                    preview.modalPresentationStyle = .fullScreen
                    vc.present(preview, animated: true)
                    call.resolve(["shown": true])
                }
            }
        }
    }

    // プレビュー画面で「完了」や「キャンセル」を押したら閉じる
    public func previewControllerDidFinish(_ previewController: RPPreviewViewController) {
        DispatchQueue.main.async {
            previewController.dismiss(animated: true)
        }
    }
}

// アプリの画面（Capacitor の画面）に、上の録画の部品を登録する
class AppViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(ScreenRecordPlugin())
    }
}
