import SwiftUI

struct PairCodeView: View {
    @EnvironmentObject var glucoseManager: GlucoseManager
    @EnvironmentObject var connectivityManager: ConnectivityManager
    @State private var code: String = ""
    @State private var isSubmitting = false
    @State private var errorMessage: String? = nil
    @State private var showRecoveryCode = false
    @FocusState private var isFocused: Bool

    var body: some View {
        ScrollView {
            VStack(spacing: 10) {
                ZStack {
                    Circle().fill(Color.blue.opacity(0.16)).frame(width: 66, height: 66)
                    Circle().stroke(Color.cyan.opacity(0.5), lineWidth: 1).frame(width: 58, height: 58)
                    Image(systemName: "applewatch.radiowaves.left.and.right")
                        .font(.system(size: 28, weight: .semibold)).foregroundStyle(.cyan)
                }

                Text("Connect LinkLoop")
                    .font(.system(size: 17, weight: .bold, design: .rounded))

                Text("Keep this screen open, then approve your Watch from LinkLoop on iPhone.")
                    .font(.system(size: 11))
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)

                HStack(spacing: 6) {
                    ProgressView().controlSize(.mini).tint(.cyan)
                    Text(connectivityManager.isPhoneReachable ? "iPhone found · awaiting approval" : "Looking for your iPhone…")
                }
                .font(.system(size: 10, weight: .semibold)).foregroundStyle(.cyan)
                .padding(.horizontal, 9).padding(.vertical, 6)
                .background(Color.cyan.opacity(0.1), in: Capsule())

                Button(showRecoveryCode ? "Hide recovery code" : "Use recovery code") {
                    showRecoveryCode.toggle()
                    isFocused = showRecoveryCode
                }
                .font(.system(size: 11))
                .buttonStyle(.plain)
                .foregroundColor(.secondary)

                if showRecoveryCode {
                    TextField("000000", text: $code)
                        .font(.system(size: 28, weight: .bold, design: .monospaced))
                        .multilineTextAlignment(.center)
                        .focused($isFocused)
                        .onChange(of: code) { _, newValue in
                            let filtered = String(newValue.filter { $0.isNumber }.prefix(6))
                            if filtered != newValue { code = filtered }
                        }

                    Button(action: { Task { await submitCode() } }) {
                        if isSubmitting { ProgressView() } else { Text("Connect") }
                    }
                    .disabled(code.count != 6 || isSubmitting)
                    .buttonStyle(.borderedProminent)
                    .tint(.blue)
                }

                if let error = errorMessage {
                    Text(error)
                        .font(.system(size: 11))
                        .foregroundColor(.red)
                        .multilineTextAlignment(.center)
                }

            }
            .padding(.horizontal, 9).padding(.bottom, 8)
        }
        .onAppear {
            connectivityManager.requestToken()
        }
    }

    private func submitCode() async {
        isSubmitting = true
        errorMessage = nil

        let baseURL = "https://linkloop-9l3x.onrender.com/api"
        guard let url = URL(string: "\(baseURL)/auth/watch-claim") else {
            errorMessage = "Invalid URL"
            isSubmitting = false
            return
        }

        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.timeoutInterval = 15

        let body = ["code": code]
        request.httpBody = try? JSONSerialization.data(withJSONObject: body)

        do {
            let (data, response) = try await URLSession.shared.data(for: request)

            guard let httpResponse = response as? HTTPURLResponse else {
                errorMessage = "No response"
                isSubmitting = false
                return
            }

            if httpResponse.statusCode == 401 {
                errorMessage = "Invalid or expired code.\nGet a new code from iPhone."
                isSubmitting = false
                return
            }

            if httpResponse.statusCode != 200 {
                errorMessage = "Error (\(httpResponse.statusCode))"
                isSubmitting = false
                return
            }

            // Parse the response
            if let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                let token = json["token"] as? String
            {

                // Save the token and user info — via the pairing writer,
                // the one unconditional token replace (explicit approval).
                await MainActor.run {
                    glucoseManager.acceptPairedToken(token)
                }

                // Apply role + thresholds from response
                if let user = json["user"] as? [String: Any] {
                    let role = user["role"] as? String ?? "warrior"
                    let linkedOwnerId = user["linkedOwnerId"] as? String
                    let low = user["lowThreshold"] as? Int ?? 70
                    let high = user["highThreshold"] as? Int ?? 180

                    await MainActor.run {
                        glucoseManager.setRole(role, linkedOwnerId: linkedOwnerId)
                        glucoseManager.lowThreshold = low
                        glucoseManager.highThreshold = high
                    }
                }
            } else {
                errorMessage = "Bad response from server"
            }
        } catch {
            errorMessage = "Connection failed.\nCheck your internet."
        }

        isSubmitting = false
    }
}
