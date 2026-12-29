// Ponte nativo tra Studio e FoundationModels (Apple Intelligence).
//
// build.rs compila questo file in una libreria statica e la collega al binario:
// a runtime non si avvia alcun processo Swift. La generazione usa solo
// SystemLanguageModel.default, testo semplice e campionamento greedy; niente
// streaming, strumenti o modelli remoti.
//
// Il framework esiste da macOS 26. Il file viene compilato con target macOS 11
// (il minimo di aarch64-apple-darwin in Rust): FoundationModels resta weak-link
// e ogni suo uso e' dentro #available(macOS 26.0, *), cosi' sui sistemi piu'
// vecchi le funzioni esportate rispondono false/None senza caricarlo.

import Foundation
import FoundationModels

/// Tempo concesso al modello per reagire a Task.cancel() prima che la chiamata
/// sincrona torni comunque None. Evita di bloccare il chiamante se il framework
/// ignora l'annullamento, senza lasciare la richiesta precedente attiva a lungo.
private let cancelGraceMilliseconds: UInt64 = 1500

/// Annullamenti arrivati prima che il job fosse registrato (corsa fra invio e
/// annullamento lato interfaccia): coda corta e limitata, come per i job omp.
private let maxPreCancelledJobs = 64

private func cString(_ pointer: UnsafePointer<CChar>?) -> String? {
    guard let pointer else { return nil }
    return String(cString: pointer)
}

private func copyToCString(_ text: String) -> UnsafeMutablePointer<CChar>? {
    text.withCString { strdup($0) }
}

private func monotonicDeadline(afterMilliseconds milliseconds: UInt64) -> UInt64 {
    let now = DispatchTime.now().uptimeNanoseconds
    let (delta, deltaOverflow) = milliseconds.multipliedReportingOverflow(by: 1_000_000)
    if deltaOverflow { return UInt64.max }
    let (deadline, sumOverflow) = now.addingReportingOverflow(delta)
    return sumOverflow ? UInt64.max : deadline
}

private func defaultModelIsAvailable() -> Bool {
    if #available(macOS 26.0, *) {
        return SystemLanguageModel.default.isAvailable
    }
    return false
}

/// Esito di una generazione vista dal thread chiamante.
private final class ResultBox: @unchecked Sendable {
    enum Outcome {
        case text(String)
        case failed
        case cancelled
        case timedOut
    }

    private let condition = NSCondition()
    private var settled = false
    private var cancelled = false
    private var value: String?

    /// Segna l'annullamento e sveglia subito chi attende. Ritorna true solo se
    /// il job era ancora in corso: un result gia' pronto non viene scartato.
    func cancel() -> Bool {
        condition.lock()
        let active = !settled && !cancelled
        if active {
            cancelled = true
            condition.broadcast()
        }
        condition.unlock()
        return active
    }

    var isCancelled: Bool {
        condition.lock()
        defer { condition.unlock() }
        return cancelled
    }

    func settle(_ text: String?) {
        condition.lock()
        if !settled {
            settled = true
            if !cancelled {
                value = text
            }
            condition.broadcast()
        }
        condition.unlock()
    }

    private func waitLocked(deadlineNanos: UInt64) -> Bool {
        while !settled && !cancelled {
            let now = DispatchTime.now().uptimeNanoseconds
            if now >= deadlineNanos { return false }
            let remaining = deadlineNanos - now
            let until = Date(timeIntervalSinceNow: Double(remaining) / 1_000_000_000)
            _ = condition.wait(until: until)
        }
        return true
    }

    func wait(deadlineNanos: UInt64) -> Outcome {
        condition.lock()
        defer { condition.unlock() }
        _ = waitLocked(deadlineNanos: deadlineNanos)
        if settled {
            if let value = value { return .text(value) }
            return cancelled ? .cancelled : .failed
        }
        if cancelled { return .cancelled }
        return .timedOut
    }

    func waitForSettled(deadlineNanos: UInt64) {
        condition.lock()
        defer { condition.unlock() }
        while !settled {
            let now = DispatchTime.now().uptimeNanoseconds
            if now >= deadlineNanos { return }
            let remaining = deadlineNanos - now
            let until = Date(timeIntervalSinceNow: Double(remaining) / 1_000_000_000)
            _ = condition.wait(until: until)
        }
    }
}

private final class Job: @unchecked Sendable {
    let box: ResultBox
    let task: Task<Void, Never>

    init(box: ResultBox, task: Task<Void, Never>) {
        self.box = box
        self.task = task
    }

    @discardableResult
    func cancel() -> Bool {
        let active = box.cancel()
        task.cancel()
        return active
    }
}

private final class JobRegistry: @unchecked Sendable {
    private let lock = NSLock()
    private var active: [String: Job] = [:]
    private var preCancelled: [String] = []

    /// Registra il job solo se l'id non e' gia' attivo ne' annullato in
    /// anticipo. La creazione del Task avviene sotto lo stesso lock: un
    /// cancel() concorrente vede sempre o il tombstone o il job completo.
    func start(id: String?, box: ResultBox, makeTask: () -> Task<Void, Never>) -> Job? {
        lock.lock()
        defer { lock.unlock() }
        if let id = id {
            if let index = preCancelled.firstIndex(of: id) {
                preCancelled.remove(at: index)
                return nil
            }
            if active[id] != nil { return nil }
            let job = Job(box: box, task: makeTask())
            active[id] = job
            return job
        }
        return Job(box: box, task: makeTask())
    }

    func finish(id: String, box: ResultBox) {
        lock.lock()
        if let job = active[id], job.box === box {
            active.removeValue(forKey: id)
        }
        lock.unlock()
    }

    func cancel(id: String) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        if let job = active[id] {
            return job.cancel()
        }
        if !preCancelled.contains(id) {
            while preCancelled.count >= maxPreCancelledJobs {
                preCancelled.removeFirst()
            }
            preCancelled.append(id)
        }
        return false
    }
}

private let registry = JobRegistry()

@available(macOS 26.0, *)
private func generateText(instructions: String, prompt: String, maxTokens: Int, box: ResultBox) async -> String? {
    do {
        let instructionText: String? = instructions.isEmpty ? nil : instructions
        let session = LanguageModelSession(
            model: SystemLanguageModel.default,
            instructions: instructionText
        )
        // "sampling" e' deprecato nell'SDK 27 ma e' l'unica etichetta presente
        // anche nell'SDK 26; la variante nuova non compilerebbe sui toolchain 26.
        let options = GenerationOptions(
            sampling: .greedy,
            temperature: nil,
            maximumResponseTokens: maxTokens
        )
        let response = try await session.respond(to: prompt, options: options)
        if Task.isCancelled || box.isCancelled { return nil }
        return response.content
    } catch {
        return nil
    }
}

@_cdecl("omp_apple_model_available")
public func ompAppleModelAvailable() -> Int32 {
    defaultModelIsAvailable() ? 1 : 0
}

@_cdecl("omp_apple_model_generate")
public func ompAppleModelGenerate(
    _ instructionsPointer: UnsafePointer<CChar>?,
    _ promptPointer: UnsafePointer<CChar>?,
    _ maxTokensRaw: UInt64,
    _ jobIdPointer: UnsafePointer<CChar>?,
    _ timeoutMilliseconds: UInt64
) -> UnsafeMutablePointer<CChar>? {
    guard defaultModelIsAvailable() else { return nil }
    guard let instructions = cString(instructionsPointer) else { return nil }
    guard let prompt = cString(promptPointer), !prompt.isEmpty else { return nil }
    guard maxTokensRaw > 0 else { return nil }

    let maxTokens = Int(min(maxTokensRaw, UInt64(Int.max)))
    let timeout = max(timeoutMilliseconds, 1)
    let jobId: String? = {
        guard let id = cString(jobIdPointer), !id.isEmpty else { return nil }
        return id
    }()

    let box = ResultBox()
    let started = registry.start(id: jobId, box: box) {
        Task.detached(priority: .userInitiated) {
            defer {
                if let id = jobId {
                    registry.finish(id: id, box: box)
                }
            }
            if Task.isCancelled || box.isCancelled {
                box.settle(nil)
                return
            }
            let text: String?
            if #available(macOS 26.0, *) {
                text = await generateText(
                    instructions: instructions,
                    prompt: prompt,
                    maxTokens: maxTokens,
                    box: box
                )
            } else {
                text = nil
            }
            box.settle(text)
        }
    }
    guard let job = started else { return nil }

    let deadline = monotonicDeadline(afterMilliseconds: timeout)
    switch box.wait(deadlineNanos: deadline) {
    case .text(let text):
        return copyToCString(text)
    case .failed:
        return nil
    case .cancelled, .timedOut:
        // Timeout o annullamento esterno: si ferma davvero il Task del modello
        // e si concede un breve margine perche' la generazione si chiuda prima
        // di tornare al chiamante.
        job.cancel()
        let graceDeadline = monotonicDeadline(afterMilliseconds: cancelGraceMilliseconds)
        box.waitForSettled(deadlineNanos: graceDeadline)
        return nil
    }
}

@_cdecl("omp_apple_model_cancel")
public func ompAppleModelCancel(_ jobIdPointer: UnsafePointer<CChar>?) -> Int32 {
    guard let id = cString(jobIdPointer), !id.isEmpty else { return 0 }
    return registry.cancel(id: id) ? 1 : 0
}

@_cdecl("omp_apple_model_free")
public func ompAppleModelFree(_ pointer: UnsafeMutablePointer<CChar>?) {
    free(pointer)
}
