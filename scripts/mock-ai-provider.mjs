// Local stand-in for an OpenAI-compatible provider, for testing the AI path (budget → call → settle)
// without a real key. Returns a canned structured answer with token usage. TEST USE ONLY.
import { createServer } from "node:http";

const port = Number(process.argv[2] ?? 3199);
createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const text = JSON.parse(body).messages.at(-1).content;
    const isNote = /مستشفى|hospital/i.test(text);
    const answer = isNote
      ? { intent: "knowledge.capture", note_title: "مستشفى النيل", note_content: "مستشفى النيل بتدفع بعد ٦٠ يوم", reply: "تمام" }
      : { intent: "chat", note_title: null, note_content: null, reply: "أهلاً! أقدر أساعدك تسجل معلومات الشغل." };
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({
      choices: [{ message: { content: JSON.stringify(answer) } }],
      usage: { prompt_tokens: 812, completion_tokens: 64 },
    }));
  });
}).listen(port, "127.0.0.1", () => console.log(`mock AI provider on ${port}`));
