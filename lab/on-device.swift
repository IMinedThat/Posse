// Lets checks use the language model built into macOS, so a scenario can be
// answered by a real model without an account, a download or a network. It only
// ever uses SystemLanguageModel, which runs on this Mac. Never part of the app.
//
// One JSON request per line in, one JSON answer per line out.
import Foundation
import FoundationModels

struct Request: Decodable {
  struct Turn: Decodable {
    var role: String
    var text: String?
    var id: String?
    var name: String?
    var arguments: String?
  }
  struct Offer: Decodable {
    var name: String
    var description: String
    var parameters: JSON
  }
  var instructions: String
  var turns: [Turn]
  var tools: [Offer]
}
indirect enum JSON: Decodable {
  case object([String: JSON]), array([JSON]), string(String), number(Double), bool(Bool), null
  init(from decoder: Decoder) throws {
    let c = try decoder.singleValueContainer()
    if c.decodeNil() { self = .null }
    else if let v = try? c.decode(Bool.self) { self = .bool(v) }
    else if let v = try? c.decode(Double.self) { self = .number(v) }
    else if let v = try? c.decode(String.self) { self = .string(v) }
    else if let v = try? c.decode([JSON].self) { self = .array(v) }
    else { self = .object(try c.decode([String: JSON].self)) }
  }
  subscript(key: String) -> JSON? { if case .object(let o) = self { return o[key] }; return nil }
  var text: String? { if case .string(let s) = self { return s }; return nil }
  var list: [JSON] { if case .array(let a) = self { return a }; return [] }
}
func schema(_ json: JSON, _ name: String) -> DynamicGenerationSchema {
  let choices = json["enum"]?.list.compactMap(\.text) ?? []
  if !choices.isEmpty { return DynamicGenerationSchema(name: name, anyOf: choices) }
  switch json["type"]?.text {
  case "object":
    let required = Set(json["required"]?.list.compactMap(\.text) ?? [])
    var properties: [DynamicGenerationSchema.Property] = []
    if case .object(let all)? = json["properties"] {
      for key in all.keys.sorted() {
        properties.append(
          .init(
            name: key, description: all[key]!["description"]?.text,
            schema: schema(all[key]!, name + "_" + key), isOptional: !required.contains(key)))
      }
    }
    return DynamicGenerationSchema(name: name, properties: properties)
  case "array":
    return DynamicGenerationSchema(arrayOf: schema(json["items"] ?? .null, name + "_item"))
  case "integer": return DynamicGenerationSchema(type: Int.self)
  case "number": return DynamicGenerationSchema(type: Double.self)
  case "boolean": return DynamicGenerationSchema(type: Bool.self)
  default: return DynamicGenerationSchema(type: String.self)
  }
}
// Posse runs the tools itself, so a call only has to be handed back to it.
struct Handed: Error { var name: String; var arguments: String }
struct Offered: Tool {
  let name: String
  let description: String
  let parameters: GenerationSchema
  func call(arguments: GeneratedContent) async throws -> String {
    throw Handed(name: name, arguments: arguments.jsonString)
  }
}
func answer(_ request: Request) async -> [String: Any] {
  do {
    let tools = try request.tools.map {
      Offered(
        name: $0.name, description: $0.description,
        parameters: try GenerationSchema(root: schema($0.parameters, $0.name), dependencies: []))
    }
    func words(_ s: String) -> [Transcript.Segment] { [.text(.init(content: s))] }
    var entries: [Transcript.Entry] = [
      .instructions(
        .init(
          segments: words(request.instructions),
          toolDefinitions: tools.map { Transcript.ToolDefinition(tool: $0) }))
    ]
    var turns = request.turns
    let last = turns.last?.role == "user" ? turns.removeLast().text ?? "" : nil
    for turn in turns {
      switch turn.role {
      case "assistant":
        entries.append(.response(.init(assetIDs: [], segments: words(turn.text ?? ""))))
      case "call":
        entries.append(
          .toolCalls(
            .init([
              .init(
                id: turn.id ?? "", toolName: turn.name ?? "",
                arguments: (try? GeneratedContent(json: turn.arguments ?? "{}"))
                  ?? GeneratedContent(properties: [:]))
            ])))
      case "output":
        entries.append(
          .toolOutput(
            .init(id: turn.id ?? "", toolName: turn.name ?? "", segments: words(turn.text ?? ""))))
      default: entries.append(.prompt(.init(segments: words(turn.text ?? ""))))
      }
    }
    let session = LanguageModelSession(
      model: SystemLanguageModel(guardrails: .permissiveContentTransformations), tools: tools,
      transcript: Transcript(entries: entries))
    // The same question always gets the same answer, so scores can be compared.
    let options = GenerationOptions(samplingMode: .greedy, maximumResponseTokens: 500)
    let reply = try await session.respond(
      to: last ?? "Answer the person now, using what the tool returned.", options: options)
    return ["text": reply.content]
  } catch let error as LanguageModelSession.ToolCallError {
    if let handed = error.underlyingError as? Handed {
      return ["call": ["name": handed.name, "arguments": handed.arguments]]
    }
    return ["error": "\(error)"]
  } catch { return ["error": String("\(error)".prefix(400))] }
}
guard case .available = SystemLanguageModel.default.availability else {
  print("{\"error\":\"unavailable\"}")
  exit(3)
}
while let line = readLine() {
  var result: [String: Any]
  do {
    let request = try JSONDecoder().decode(Request.self, from: Data(line.utf8))
    let started = Date()
    result = await answer(request)
    result["seconds"] = Date().timeIntervalSince(started)
  } catch { result = ["error": "bad request"] }
  print(String(data: try! JSONSerialization.data(withJSONObject: result), encoding: .utf8)!)
  fflush(stdout)
}
