const SlashCommandBase = require('../SlashCommandBase.js');
const MainQuest = require('../MainQuest.js');

function describe(mainQuest) {
    const lines = [`## ${mainQuest.title} (${mainQuest.status})`, '', `**Premise:** ${mainQuest.premise}`];
    if (mainQuest.playerGoal) lines.push(`**Player goal:** ${mainQuest.playerGoal}`);
    lines.push(`**Hidden truth:** ${mainQuest.hiddenTruth}`, `**Antagonist:** ${mainQuest.antagonist.description}`,
        `**Turns since progress:** ${mainQuest.turnsSinceProgress}`);
    if (mainQuest.pendingEnding) lines.push('Ending recorded. Use `/mainquest action=resume` to finish it.');
    if (mainQuest.pressure.playerFacingText) lines.push(`**Pressure:** ${mainQuest.pressure.playerFacingText}`);
    lines.push('', '### Stages');
    mainQuest.stages.forEach((stage, index) => {
        const marker = index === mainQuest.currentStageIndex && mainQuest.status === 'active' ? ' ← current' : '';
        lines.push(`${index + 1}. **${stage.title}** [${stage.status}]${marker} — ${stage.outline} _(exit: ${stage.exitCondition})_`);
        if (stage.outcome) lines.push(`   - Outcome: ${stage.outcome}`);
        if (mainQuest.usesSubstages && marker && !stage.substages) lines.push('   - Substage plan pending. Use `/mainquest action=resume`.');
        stage.substages?.forEach((substage, offset) => {
            const current = marker && offset === stage.currentSubstageIndex ? ' ← current' : '';
            lines.push(`   - ${offset + 1}. **${substage.title}** [${substage.status}]${current} — ${substage.outline} _(exit: ${substage.exitCondition})_`);
            if (substage.outcome) lines.push(`     - Outcome: ${substage.outcome}`);
            if (current && !substage.questId) lines.push('     - Quest pending. Use `/mainquest action=resume`.');
            if (current && substage.questId && substage.detail?.introProse) lines.push('     - Introduction pending. Use `/mainquest action=resume`.');
        });
    });
    if (mainQuest.roles.length) {
        lines.push('', '### Roles');
        for (const role of mainQuest.roles) {
            lines.push(`- **${role.key}**: ${role.description} → ${role.boundTo ? `${role.boundTo.type} ${role.boundTo.name || role.boundTo.id}` : 'unbound'}`);
        }
    }
    if (mainQuest.lockedFacts.length) {
        lines.push('', '### Established facts', ...mainQuest.lockedFacts.map(fact => `- ${fact}`));
    }
    lines.push('', '### Endings', ...mainQuest.endings.map(ending => `- ${ending.id}: ${ending.description}`));
    if (mainQuest.reachedEnding) lines.push('', `**Reached ending:** ${mainQuest.reachedEnding.description}`);
    return lines.join('\n');
}

class MainQuestCommand extends SlashCommandBase {
    static get name() {
        return 'mainquest';
    }

    static get description() {
        return 'Start, inspect, check, resume, generate its current quest or abandon the main quest.';
    }

    static get args() {
        return [
            { name: 'action', type: 'string', required: true },
            { name: 'goal', type: 'string', required: false },
            { name: 'mode', type: 'string', required: false }
        ];
    }

    static get usage() {
        return '/mainquest action=start|status|check|stage|resume|abandon [goal="What my character wants"] [mode=new|sequel|auto]';
    }

    static async execute(interaction, args = {}) {
        const runtime = interaction?.mainQuestRuntime;
        if (!runtime) {
            throw new Error('The main quest runtime is unavailable in this command context.');
        }
        const action = typeof args.action === 'string' ? args.action.trim().toLowerCase() : '';
        const reply = content => interaction.reply({ content, ephemeral: false });
        if (action === 'status') {
            const active = MainQuest.getActive();
            const offer = MainQuest.getOffer();
            if (!active) {
                await reply(`No active main quest. Offer state: ${offer.state}${offer.followUpOf ? ` (follow-up of ${offer.followUpOf})` : ''}. Past main quests: ${MainQuest.getAll().length}.`);
                return;
            }
            await reply(describe(active));
            return;
        }
        if (action === 'start') {
            const request = {};
            if (typeof args.goal === 'string' && args.goal.trim()) request.goal = args.goal.trim();
            if (typeof args.mode === 'string' && args.mode.trim()) request.mode = args.mode.trim().toLowerCase();
            const mainQuest = await runtime.start(request);
            await reply(`Main quest started: **${mainQuest.title}**\n\n${mainQuest.premise}`);
            return;
        }
        if (action === 'check') {
            const result = await runtime.runCheck({ reason: 'manual' });
            const outcome = result?.stageOutcome || result?.substageOutcome;
            await reply(result ? `Main quest check: progress **${result.progress}**${outcome ? ` — ${outcome}` : ''}.` : 'There is no active main quest to check.');
            return;
        }
        if (action === 'stage') {
            const { mainQuest, stage, substage, quest } = await runtime.generateCurrentStageQuest();
            const step = substage ? `, substage **${substage.title}**` : '';
            await reply(`Generated quest for current stage ${mainQuest.currentStageIndex + 1}, **${stage.title}**${step}: **${quest.name}**. The stage definition and earlier progress are preserved.`);
            return;
        }
        if (action === 'resume') {
            const { mainQuest, ending, stage, substage, quest } = await runtime.resumeCurrentStage();
            if (ending) {
                await reply(`Finished **${mainQuest.title}**. ${ending.description}`);
                return;
            }
            await reply(`Resumed **${stage.title}** / **${substage.title}** with quest **${quest.name}**.`);
            return;
        }
        if (action === 'abandon') {
            const abandoned = await runtime.abandon();
            await reply(`Abandoned the main quest **${abandoned.title}**. Its antagonist and consequences remain in the world.`);
            return;
        }
        throw new Error(`Unknown action "${args.action}". Usage: ${this.usage}`);
    }
}

module.exports = MainQuestCommand;
