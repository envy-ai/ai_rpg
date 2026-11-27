const test = require('node:test');
const assert = require('node:assert/strict');

const Globals = require('../Globals.js');
const Player = require('../Player.js');
const SettingInfo = require('../SettingInfo.js');
const {
    withTempPlayerEnvironment: withTempPlayerEnvironmentBase
} = require('./helpers/needBarFixtures.js');

function withTempPlayerEnvironment(run, configOverrides = {}) {
    return withTempPlayerEnvironmentBase({
        prefix: 'ai-rpg-float-health-',
        attributes: [
            { id: 'constitution', label: 'Constitution', default: 10 }
        ],
        configStyle: 'standard-force-health',
        configOverrides,
        manageWorldTime: true
    }, run);
}

test('current health can be a persisted finite float', () => {
    withTempPlayerEnvironment(() => {
        const player = new Player({
            id: 'float-health',
            name: 'Float Health',
            health: 10.25
        });

        assert.equal(player.health, 10.25);
        assert.equal(player.getStatus().health, 10.25);
        assert.equal(player.toJSON().health, 10.25);

        const result = player.modifyHealth(-0.5, 'fractional damage');
        assert.equal(player.health, 9.75);
        assert.equal(result.change, -0.5);
    });
});

test('level changes preserve fractional health ratios without rounding', () => {
    withTempPlayerEnvironment(() => {
        const player = new Player({
            id: 'float-health-level',
            name: 'Float Health Level'
        });

        assert.equal(player.maxHealth, 20);
        player.setHealth(5.5);
        player.setLevel(2);

        assert.equal(player.maxHealth, 25);
        assert.ok(Math.abs(player.health - 6.875) < 1e-12);
    });
});

test('world level-up health policy preserves fractional HP percentage for manual and experience-driven levels when off', () => {
    withTempPlayerEnvironment(() => {
        const previousGetter = Globals.getCurrentSetting;
        const setting = new SettingInfo({ name: 'Level-up health fixture', levelUpRestoresHealth: false });
        Globals.getCurrentSetting = () => setting;
        try {
            const actor = new Player({ id: 'level-up-health-fixture', name: 'Wounded Actor', health: 5.5 });
            actor.levelUp();
            assert.equal(actor.level, 2);
            assert.equal(actor.maxHealth, 25);
            assert.ok(Math.abs(actor.health - 6.875) < 1e-12);

            actor.withNeedBarMutation(() => actor.addRawExperience(100));
            assert.equal(actor.level, 3);
            assert.equal(actor.maxHealth, 30);
            assert.ok(Math.abs(actor.health - 8.25) < 1e-12);

            for (const savedMaxHealth of [undefined, 20]) {
                const seeded = new Player({ id: `level-up-health-seeded-${savedMaxHealth}`,
                    name: 'Experienced Wounded Actor', health: 5.5, experience: 100, savedMaxHealth });
                assert.equal(seeded.level, 2);
                assert.equal(seeded.maxHealth, 25);
                assert.ok(Math.abs(seeded.health - 6.875) < 1e-12);
            }

            actor.setHealth(0);
            actor.levelUp();
            assert.equal(actor.health, 0);

            setting.levelUpRestoresHealth = true;
            actor.levelUp();
            assert.equal(actor.health, actor.maxHealth);
        } finally {
            Globals.getCurrentSetting = previousGetter;
            SettingInfo.delete(setting.id);
        }
    });
});

test('configured health regen restores a percentage of max health over elapsed minutes', () => {
    withTempPlayerEnvironment(() => {
        Globals.worldTime = { dayIndex: 0, timeMinutes: 0 };
        const player = new Player({
            id: 'float-health-regen',
            name: 'Float Health Regen'
        });
        player.setHealth(10);

        const initialAdjustments = Player.applyStatusEffectNeedBarsToAll();
        assert.equal(player.health, 10);
        assert.deepEqual(initialAdjustments, []);

        Globals.worldTime = { dayIndex: 1, timeMinutes: 0 };
        const adjustments = Player.applyStatusEffectNeedBarsToAll();

        assert.equal(player.maxHealth, 20);
        assert.ok(Math.abs(player.health - 15) < 1e-9);
        assert.equal(adjustments.length, 1);
        assert.equal(adjustments[0].bar, 'Health');
        assert.equal(adjustments[0].needBarName, 'Health');
        assert.ok(Math.abs(adjustments[0].delta - 5) < 1e-9);
        assert.equal(adjustments[0].ticksApplied, 1440);
    }, {
        healthRegenPercentPerMinute: 0.01736111111
    });
});
