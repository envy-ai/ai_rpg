'use strict';

const LLMClient = require('./LLMClient.js');
const Globals = require('./Globals.js');
const { runPromptWithParseRetries, resolveConfiguredPromptMaxAttempts } = require('./PromptRetryPolicy.js');

async function runTechniqueAssessment({
    label, title, systemPrompt, generationPrompt, expectedXmlRootTag, parse, buildRetryInstruction, clientId, conversation
}) {
    if (conversation !== null && (!conversation || typeof conversation !== 'object'
        || !Array.isArray(conversation.messages) || !conversation.messages.length
        || conversation.messages[0]?.role !== 'system' || typeof conversation.messages[0]?.content !== 'string'
        || !conversation.messages[0].content.trim()
        || typeof conversation.metadataLabel !== 'string' || !conversation.metadataLabel.trim()
        || typeof conversation.appendLogSection !== 'function' || typeof conversation.onAccepted !== 'function')) {
        throw new Error('Technique assessment conversation requires the actual parent messages, metadataLabel, appendLogSection, and onAccepted callback.');
    }
    const requestLabel = conversation ? conversation.metadataLabel : label;
    const question = { role: 'user', content: conversation ? `${systemPrompt}\n\n${generationPrompt}` : generationPrompt };
    const parentMessages = conversation ? [...conversation.messages] : null;
    const initialMessages = conversation
        ? [...parentMessages, question]
        : [{ role: 'system', content: systemPrompt }, question];
    const ai = LLMClient.resolveEffectiveAiConfiguration(requestLabel, Globals.config).aiConfig;
    let attemptMessages;
    const taskTranscript = () => attemptMessages.slice(parentMessages.length)
        .map(message => `${message.role}: ${message.content}`).join('\n\n');
    const result = await runPromptWithParseRetries({
        metadataLabel: requestLabel, maxAttempts: resolveConfiguredPromptMaxAttempts(ai),
        messages: initialMessages,
        complete: async ({ messages }) => {
            attemptMessages = messages;
            try {
                return await LLMClient.chatCompletion({ messages, metadataLabel: requestLabel, metadata: { clientId }, validateXML: false,
                    ...(conversation ? { queueReservation: conversation.queueReservation } : {}),
                    expectedXmlRootTag, throwOnError: true, allowToolCalls: false,
                    additionalPayload: { tools: [], tool_choice: 'none' } });
            } catch (cause) {
                if (conversation) {
                    conversation.appendLogSection({ title: `${title} transport failure`,
                        content: `${taskTranscript()}\n\n${cause.stack || cause.message}` });
                } else {
                    await LLMClient.logPrompt({ prefix: label, metadataLabel: label, systemPrompt, generationPrompt,
                        response: '', sections: [{ title: 'Transport failure', content: cause.stack || cause.message }] });
                }
                throw cause;
            }
        },
        parse,
        buildRetryInstruction,
        onAttempt: ({ attempt, response, error, accepted }) => conversation
            ? conversation.appendLogSection({ title: `${title} attempt ${attempt}`,
                content: `${taskTranscript()}\n\n=== RESPONSE ===\n${response}\n\n=== VALIDATION ===\n${accepted ? 'accepted' : error.message}` })
            : LLMClient.logPrompt({ prefix: label, metadataLabel: label,
                systemPrompt, generationPrompt, response,
                sections: [{ title: 'Validation', content: accepted ? 'accepted' : error.message },
                    { title: 'Complete attempt conversation', content: JSON.stringify(attemptMessages) }] })
    });
    if (conversation) {
        // Corrections remain in the attempt log; only the accepted exchange is
        // authoritative context for later commands and parent checkpoints.
        const answer = { role: 'assistant', content: result.response };
        await conversation.onAccepted({ messages: [...parentMessages, question, answer], question, answer });
    }
    return result.value;
}

module.exports = { runTechniqueAssessment };
