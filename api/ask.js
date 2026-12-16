const fs = require('fs');
const path = require('path');
const { getKey, invalidateKey } = require('../keygen');

function readBrief() {
  return fs.readFileSync(path.join(process.cwd(), 'BRIEF.md'), 'utf8');
}

module.exports = async function handler(request, response) {
  if (request.method !== 'POST') return response.status(405).json({ error: 'Use POST.' });
  const { date, time, question } = request.body || {};
  const typedQuestion = question?.trim();
  if (!typedQuestion && (!date || !time)) return response.status(400).json({ error: { message: 'Type a question or enter a class date and time.', fix: 'Use Ask the AI for a question, or Set class schedule for a reminder.' } });

  try {
    const { apiKey } = await getKey();
    const instructions = `${readBrief()}\n\nScope rule: Only answer questions about cameras, camera accessories, video production, class reminders, or the camera checklist. For unrelated questions, say briefly: “I can only help with camera and video production questions.” Do not answer the unrelated question. Safety rule: Only if the student asks how to open, repair, force, or safely handle a camera, battery, charger, or SD card, give this safe reminder: “Turn the camera off, ask the teacher if you need help, and follow the camera manual.” Never give repair instructions.`;
    let openAIResponse = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'gpt-5.6-luna',
      instructions,
      input: typedQuestion ? `Answer this student's camera or video-production question directly and briefly. If it is unrelated, use the scope rule and do not answer it. Apply the camera safety rule only when it is about unsafe camera or equipment handling. Student question: ${typedQuestion}` : `The student has video production class on ${date} at ${time}. Give one very short, loud, friendly reminder for the end of class.`,
    }),
    });
    if (openAIResponse.status === 401) {
      invalidateKey();
      const fresh = await getKey({ force: true });
      openAIResponse = await fetch('https://api.openai.com/v1/responses', {
        method: 'POST', headers: { Authorization: `Bearer ${fresh.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'gpt-5.6-luna', instructions, input: typedQuestion ? `Answer this student's camera or video-production question directly and briefly. If it is unrelated, use the scope rule and do not answer it. Apply the camera safety rule only when it is about unsafe camera or equipment handling. Student question: ${typedQuestion}` : `The student has video production class on ${date} at ${time}. Give one very short, loud, friendly reminder for the end of class.` }),
      });
    }

    if (!openAIResponse.ok) throw Object.assign(new Error('OpenAI could not answer.'), { fix: 'Check the MindDo key or try again later.' });
    const result = await openAIResponse.json();
    const message = result.output_text || result.output?.flatMap((item) => item.content || []).map((item) => item.text || item.value || '').filter(Boolean).join('\n') || 'Turn the camera off, ask the teacher if you need help, and follow the camera manual.';
    return response.status(200).json({ message });
  } catch (error) {
    const safeError = error.fix ? error : Object.assign(new Error('The AI request failed.'), { fix: 'Check the MindDo settings, internet connection, and Vercel environment variables.' });
    console.error(safeError.fix);
    return response.status(502).json({ error: { message: safeError.message, fix: safeError.fix } });
  }
};
