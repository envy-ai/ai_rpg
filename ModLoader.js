/**
 * ModLoader - Loads and initializes mods from the mods/ directory
 * 
 * Each mod is a subdirectory of mods/ containing one or both of:
 * - mod.js: Main entry point that exports a register(scope) function
 * - defs/: Optional YAML overlays merged onto root defs/*.yaml
 * - prompts/ (optional): Custom prompt templates
 * - public/ (optional): Client-side assets (JS, CSS, images)
 */

const fs = require('fs');
const path = require('path');
const {
    freezeEnabledModManifests,
    getEnabledModDirectoryNames,
    getEnabledModManifests
} = require('./ModDiscovery.js');

class ModLoader {
    constructor(baseDir, { config = undefined } = {}) {
        this.baseDir = baseDir;
        this.modsDir = path.join(baseDir, 'mods');
        this.config = config;
        this.loadedMods = new Map();
        this.modPromptEnvs = new Map();
    }

    /**
     * Get list of valid mod directories
     * @returns {string[]} Array of mod directory names
     */
    getModDirectories() {
        return getEnabledModDirectoryNames(this.baseDir, { config: this.config });
    }

    /**
     * Load all mods and register them with the provided scope
     * @param {Object} scope - The apiScope object from server.js
     * @returns {Object} Summary of loaded mods
     */
    loadMods(scope) {
        const modManifests = freezeEnabledModManifests(this.baseDir, { config: this.config });
        const modDirs = modManifests.map(manifest => manifest.name);
        const results = {
            loaded: [],
            failed: [],
            total: modDirs.length
        };

        if (modDirs.length === 0) {
            console.log('🔌 No mods found in mods/ directory');
            return results;
        }

        console.log(`🔌 Found ${modDirs.length} mod(s) to load...`);

        for (const modName of modDirs) {
            try {
                this.loadMod(modName, scope);
                results.loaded.push(modName);
                console.log(`   ✅ Loaded mod: ${modName}`);
            } catch (error) {
                results.failed.push({ name: modName, error: error.message });
                console.error(`   ❌ Failed to load mod "${modName}":`, error.message);
            }
        }

        if (results.loaded.length > 0) {
            console.log(`🔌 Successfully loaded ${results.loaded.length} mod(s)`);
        }

        return results;
    }

    /**
     * Load a single mod
     * @param {string} modName - Name of the mod directory
     * @param {Object} scope - The apiScope object
     */
    loadMod(modName, scope) {
        const manifest = getEnabledModManifests(this.baseDir, { config: this.config }).find(entry => entry.name === modName);
        if (!manifest) {
            throw new Error(`Mod "${modName}" is disabled or missing mod.js/defs.`);
        }
        const modDir = manifest.dir;
        const modJsPath = path.join(modDir, 'mod.js');
        const hasModJs = Boolean(manifest.hasModJs);
        const hasDefsDir = Boolean(manifest.hasDefsDir);

        if (!hasModJs) {
            this.loadedMods.set(modName, {
                name: modName,
                dir: modDir,
                hasModJs: false,
                hasDefsDir,
                dataOnly: true,
                mod: {},
                meta: {
                    name: modName,
                    dataOnly: true
                }
            });
            return;
        }

        // Clear require cache to allow hot reloading in development
        delete require.cache[require.resolve(modJsPath)];

        const mod = require(modJsPath);

        if (typeof mod.register !== 'function') {
            throw new Error(`mod.js must export a register(scope) function`);
        }

        const modConfig = this.#loadModConfigFromDirectory(modName, modDir, mod);

        // Create a mod-specific scope with additional helpers
        const modScope = this.createModScope(modName, modDir, scope, {
            mod,
            modConfig
        });

        // Call the mod's register function
        mod.register(modScope);

        // Store mod info
        this.loadedMods.set(modName, {
            name: modName,
            dir: modDir,
            hasModJs: true,
            hasDefsDir,
            dataOnly: false,
            mod: mod,
            meta: mod.meta || {},
            config: modConfig
        });
    }

    /**
     * Create a scope object for a specific mod
     * @param {string} modName - Name of the mod
     * @param {string} modDir - Path to mod directory
     * @param {Object} scope - The base apiScope
     * @returns {Object} Extended scope for the mod
     */
    createModScope(modName, modDir, scope, { mod = {}, modConfig = null } = {}) {
        const nunjucks = scope.nunjucks;
        const modExtensionRegistry = scope.modExtensionRegistry || null;

        // Create a Nunjucks environment for this mod's prompts
        const modPromptsDir = path.join(modDir, 'prompts');
        let modPromptEnv = null;

        if (fs.existsSync(modPromptsDir) && nunjucks) {
            modPromptEnv = nunjucks.configure(modPromptsDir, {
                autoescape: false
            });
            if (typeof scope.addEvalFilter === 'function') {
                scope.addEvalFilter(modPromptEnv);
            }
            this.modPromptEnvs.set(modName, modPromptEnv);
        }

        const modScope = Object.create(scope);
        
        Object.assign(modScope, {
            // Mod-specific properties
            modName,
            modDir,
            modPromptsDir,
            modPromptEnv,
            modPublicDir: path.join(modDir, 'public'),
            modAssetsDir: path.join(modDir, 'assets'),

            // Helper to get mod's public URL path
            getModPublicUrl: (filePath = '') => {
                const normalized = filePath.startsWith('/') ? filePath.slice(1) : filePath;
                return `/mods/${modName}/${normalized}`;
            },

            getModAssetUrl: (filePath = '') => {
                const normalized = String(filePath || '').replace(/^\/+/, '');
                if (!normalized) {
                    throw new Error(`Mod "${modName}" asset path cannot be empty.`);
                }
                if (normalized.split('/').includes('..')) {
                    throw new Error(`Mod "${modName}" asset path cannot contain "..".`);
                }
                return `/mods/${modName}/assets/${normalized}`;
            },

            // Helper to render a mod prompt template
            renderModPrompt: (templateName, context = {}) => {
                if (!modPromptEnv) {
                    throw new Error(`Mod "${modName}" has no prompts directory`);
                }
                return modPromptEnv.render(templateName, context);
            },

            // Helper to register a mod API route with namespaced path
            registerModRoute: (method, path, handler) => {
                const fullPath = `/api/mods/${modName}${path.startsWith('/') ? path : '/' + path}`;
                const app = scope.app;

                switch (method.toLowerCase()) {
                    case 'get':
                        app.get(fullPath, handler);
                        break;
                    case 'post':
                        app.post(fullPath, handler);
                        break;
                    case 'put':
                        app.put(fullPath, handler);
                        break;
                    case 'delete':
                        app.delete(fullPath, handler);
                        break;
                    case 'patch':
                        app.patch(fullPath, handler);
                        break;
                    default:
                        throw new Error(`Unsupported HTTP method: ${method}`);
                }

                console.log(`      📡 Registered route: ${method.toUpperCase()} ${fullPath}`);
                return fullPath;
            },

            registerUiPage: options => {
                if (!modExtensionRegistry) throw new Error('Mod UI pages require the extension registry.');
                const page = modExtensionRegistry.registerUiPage({ ...options, modName });
                const viewsDir = path.join(modDir, 'views');
                const env = new nunjucks.Environment(new nunjucks.FileSystemLoader([viewsDir, path.join(this.baseDir, 'views')]), { autoescape: true });
                const render = (req, res, next) => {
                    try {
                        const context = { page, modName, modPublicUrl: `/mods/${modName}`, apiBase: `/api/mods/${modName}`, storyId: req.params.storyId || null, nodeId: req.params.nodeId || null, currentPage: `${modName}:${page.id}`, gameLoaded: require('./Globals').gameLoaded, modScripts: page.scripts.map(file => `/mods/${modName}/${file}`), modStyles: page.styles.map(file => `/mods/${modName}/${file}`), modNavigationItems: modExtensionRegistry.getUiPages().filter(p => p.navigationLabel) };
                        res.send(env.render('mod-page.njk', context));
                    } catch (error) { next(error); }
                };
                scope.app.get(page.url, render);
                scope.app.get(`${page.url}/:storyId`, render);
                scope.app.get(`${page.url}/:storyId/:nodeId`, render);
                return page;
            },
            registerNewGameDraftProvider: provider => modExtensionRegistry.registerNewGameDraftProvider({ modName, provider }),

            // Reference to the mod loader for inter-mod communication
            modLoader: this,

            // Mod configuration
            modConfig: modConfig || this.#loadModConfigFromDirectory(modName, modDir, mod),

            modExtensionRegistry,

            registerGameplayRequestGuard: (contributor) => {
                if (!modExtensionRegistry) throw new Error(`Mod "${modName}" requires ModExtensionRegistry for gameplay request guards.`);
                return modExtensionRegistry.registerGameplayRequestGuard({ modName, contributor });
            },

            registerRuntimeResetContributor: (contributor) => {
                if (!modExtensionRegistry) throw new Error(`Mod "${modName}" requires ModExtensionRegistry for runtime reset contributors.`);
                return modExtensionRegistry.registerRuntimeResetContributor({ modName, contributor });
            },

            registerTurnCompletionContributor: (contributor) => {
                if (!modExtensionRegistry) throw new Error(`Mod "${modName}" requires ModExtensionRegistry for turn completion contributors.`);
                return modExtensionRegistry.registerTurnCompletionContributor({ modName, contributor });
            },

            registerGameplayRequestSettlementContributor: (contributor) => {
                if (!modExtensionRegistry) throw new Error(`Mod "${modName}" requires ModExtensionRegistry for gameplay request settlement contributors.`);
                return modExtensionRegistry.registerGameplayRequestSettlementContributor({ modName, contributor });
            },

            registerChatTool: (options = {}) => {
                if (!modExtensionRegistry || typeof modExtensionRegistry.registerChatTool !== 'function') {
                    throw new Error(`Mod "${modName}" cannot register chat tools because no ModExtensionRegistry is available.`);
                }
                return modExtensionRegistry.registerChatTool({
                    ...options,
                    modName
                });
            },

            registerXmlEvent: (options = {}) => {
                if (!modExtensionRegistry || typeof modExtensionRegistry.registerXmlEvent !== 'function') {
                    throw new Error(`Mod "${modName}" cannot register XML events because no ModExtensionRegistry is available.`);
                }
                return modExtensionRegistry.registerXmlEvent({
                    ...options,
                    modName
                });
            },

            registerBaseContextContributor: (contributor, { placement = 'shared' } = {}) => {
                if (!modExtensionRegistry || typeof modExtensionRegistry.registerBaseContextContributor !== 'function') {
                    throw new Error(`Mod "${modName}" cannot register base context contributors because no ModExtensionRegistry is available.`);
                }
                return modExtensionRegistry.registerBaseContextContributor({ modName, contributor, placement });
            },

            registerPlayerActionPromptStep: (options = {}) => {
                if (!modExtensionRegistry || typeof modExtensionRegistry.registerPlayerActionPromptStep !== 'function') {
                    throw new Error(`Mod "${modName}" cannot register player-action prompt steps because no ModExtensionRegistry is available.`);
                }
                return modExtensionRegistry.registerPlayerActionPromptStep({
                    ...options,
                    modName
                });
            },

            registerGenerationPromptInstruction: (options = {}) => {
                if (!modExtensionRegistry || typeof modExtensionRegistry.registerGenerationPromptInstruction !== 'function') {
                    throw new Error(`Mod "${modName}" cannot register generation prompt instructions because no ModExtensionRegistry is available.`);
                }
                return modExtensionRegistry.registerGenerationPromptInstruction({
                    ...options,
                    modName
                });
            },

            registerActorStatusContributor: (contributor) => {
                if (!modExtensionRegistry || typeof modExtensionRegistry.registerActorStatusContributor !== 'function') {
                    throw new Error(`Mod "${modName}" cannot register actor status contributors because no ModExtensionRegistry is available.`);
                }
                return modExtensionRegistry.registerActorStatusContributor({ modName, contributor });
            },

            registerAttributeModifierContributor: (contributor, { equipment = false } = {}) => {
                if (!modExtensionRegistry || typeof modExtensionRegistry.registerAttributeModifierContributor !== 'function') {
                    throw new Error(`Mod "${modName}" cannot register attribute modifier contributors because no ModExtensionRegistry is available.`);
                }
                return modExtensionRegistry.registerAttributeModifierContributor({ modName, contributor, equipment });
            },

            registerStatusEffectContributor: (contributor) => {
                if (!modExtensionRegistry || typeof modExtensionRegistry.registerStatusEffectContributor !== 'function') {
                    throw new Error(`Mod "${modName}" cannot register status effect contributors because no ModExtensionRegistry is available.`);
                }
                return modExtensionRegistry.registerStatusEffectContributor({ modName, contributor });
            },

            registerThingTargetStatusEffectContributor: (contributor) => {
                if (!modExtensionRegistry || typeof modExtensionRegistry.registerThingTargetStatusEffectContributor !== 'function') {
                    throw new Error(`Mod "${modName}" cannot register Thing target status effect contributors because no ModExtensionRegistry is available.`);
                }
                return modExtensionRegistry.registerThingTargetStatusEffectContributor({ modName, contributor });
            },

            registerThingPromptContributor: (contributor) => {
                if (!modExtensionRegistry || typeof modExtensionRegistry.registerThingPromptContributor !== 'function') {
                    throw new Error(`Mod "${modName}" cannot register Thing prompt contributors because no ModExtensionRegistry is available.`);
                }
                return modExtensionRegistry.registerThingPromptContributor({ modName, contributor });
            },

            registerInventorySyncContributor: (contributor) => {
                if (!modExtensionRegistry || typeof modExtensionRegistry.registerInventorySyncContributor !== 'function') {
                    throw new Error(`Mod "${modName}" cannot register inventory sync contributors because no ModExtensionRegistry is available.`);
                }
                return modExtensionRegistry.registerInventorySyncContributor({ modName, contributor });
            },

            registerSceneSummarizeContributor: (contributor) => {
                if (!modExtensionRegistry || typeof modExtensionRegistry.registerSceneSummarizeContributor !== 'function') {
                    throw new Error(`Mod "${modName}" cannot register scene summarize contributors because no ModExtensionRegistry is available.`);
                }
                return modExtensionRegistry.registerSceneSummarizeContributor({ modName, contributor });
            },

            registerSettingTab: (options = {}) => {
                if (!modExtensionRegistry || typeof modExtensionRegistry.registerSettingTab !== 'function') {
                    throw new Error(`Mod "${modName}" cannot register setting tabs because no ModExtensionRegistry is available.`);
                }
                return modExtensionRegistry.registerSettingTab({
                    ...options,
                    modName
                });
            },

            registerSettingField: (options = {}) => {
                if (!modExtensionRegistry || typeof modExtensionRegistry.registerSettingField !== 'function') {
                    throw new Error(`Mod "${modName}" cannot register setting fields because no ModExtensionRegistry is available.`);
                }
                return modExtensionRegistry.registerSettingField({
                    ...options,
                    modName
                });
            },

            registerEntityField: (options = {}) => {
                if (!modExtensionRegistry || typeof modExtensionRegistry.registerEntityField !== 'function') {
                    throw new Error(`Mod "${modName}" cannot register entity fields because no ModExtensionRegistry is available.`);
                }
                return modExtensionRegistry.registerEntityField({
                    ...options,
                    modName
                });
            },

            registerEntityValidator: (options = {}) => {
                if (!modExtensionRegistry || typeof modExtensionRegistry.registerEntityValidator !== 'function') {
                    throw new Error(`Mod "${modName}" cannot register entity validators because no ModExtensionRegistry is available.`);
                }
                return modExtensionRegistry.registerEntityValidator({
                    ...options,
                    modName
                });
            },

            registerThingImageBadge: (options = {}) => {
                if (!modExtensionRegistry || typeof modExtensionRegistry.registerThingImageBadge !== 'function') {
                    throw new Error(`Mod "${modName}" cannot register Thing image badges because no ModExtensionRegistry is available.`);
                }
                return modExtensionRegistry.registerThingImageBadge({
                    ...options,
                    modName
                });
            },

            registerThingContextAction: (options = {}) => {
                if (!modExtensionRegistry || typeof modExtensionRegistry.registerThingContextAction !== 'function') {
                    throw new Error(`Mod "${modName}" cannot register Thing context actions because no ModExtensionRegistry is available.`);
                }
                return modExtensionRegistry.registerThingContextAction({
                    ...options,
                    modName
                });
            },

            registerStartupValidator: (validator) => {
                if (!modExtensionRegistry || typeof modExtensionRegistry.registerStartupValidator !== 'function') {
                    throw new Error(`Mod "${modName}" cannot register startup validators because no ModExtensionRegistry is available.`);
                }
                return modExtensionRegistry.registerStartupValidator({ modName, validator });
            }
        });

        return modScope;
    }

    /**
     * Get configuration for a specific mod
     * @param {string} modName 
     */
    getModConfig(modName) {
        const modInfo = this.loadedMods.get(modName);
        if (!modInfo) return {};

        return this.#loadModConfigFromDirectory(modName, modInfo.dir, modInfo.mod);
    }

    #loadModConfigFromDirectory(modName, modDir, mod = {}) {
        const configPath = path.join(modDir, 'config.json');
        let config = {};

        // Load saved config if exists
        if (fs.existsSync(configPath)) {
            try {
                config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
            } catch (e) {
                console.warn(`Failed to load config for mod ${modName}:`, e.message);
            }
        }

        // Apply defaults from schema if available
        if (mod.configSchema) {
            for (const [key, schema] of Object.entries(mod.configSchema)) {
                if (config[key] === undefined && schema.default !== undefined) {
                    config[key] = schema.default;
                }
            }
        }

        return config;
    }

    /**
     * Get configurations and schemas for all loaded mods
     * @returns {Array} Array of { name, schema, config }
     */
    getModConfigs() {
        const configs = [];
        for (const [modName, modInfo] of this.loadedMods) {
            if (modInfo.mod.configSchema) {
                configs.push({
                    name: modName,
                    displayName: modInfo.meta?.name || modName,
                    schema: modInfo.mod.configSchema,
                    config: this.getModConfig(modName)
                });
            }
        }
        return configs;
    }

    /**
     * Save configuration for a mod
     * @param {string} modName 
     * @param {Object} newConfig 
     */
    saveModConfig(modName, newConfig) {
        const modInfo = this.loadedMods.get(modName);
        if (!modInfo) {
            throw new Error(`Mod ${modName} not found`);
        }
        const configPath = path.join(modInfo.dir, 'config.json');
        fs.writeFileSync(configPath, JSON.stringify(newConfig, null, 2), 'utf8');

    }

    /**
     * Setup static file serving for mod public directories
     * @param {Object} app - Express app
     * @param {Object} express - Express module
     */
    setupStaticServing(app, express) {
        const modManifests = freezeEnabledModManifests(this.baseDir, { config: this.config });

        for (const manifest of modManifests) {
            const publicDir = path.join(manifest.dir, 'public');
            if (fs.existsSync(publicDir)) {
                const urlPath = `/mods/${manifest.name}`;
                app.use(urlPath, express.static(publicDir));
                console.log(`   📁 Serving static files: ${urlPath} -> ${publicDir}`);
            }
            const assetsDir = path.join(manifest.dir, 'assets');
            if (fs.existsSync(assetsDir)) {
                app.use(`/mods/${manifest.name}/assets`, express.static(assetsDir));
                console.log(`   📁 Serving static files: /mods/${manifest.name}/assets -> ${assetsDir}`);
            }
        }
    }

    /**
     * Get client-side script paths for all mods that have public JS
     * @returns {Array} Array of {modName, scripts} objects
     */
    getModClientScripts() {
        const scripts = [];

        for (const [modName, modInfo] of this.loadedMods) {
            const jsDir = path.join(modInfo.dir, 'public', 'js');
            if (!fs.existsSync(jsDir)) {
                continue;
            }

            const jsFiles = fs.readdirSync(jsDir)
                .filter(f => f.endsWith('.js'))
                .map(f => `/mods/${modName}/js/${f}`);

            if (jsFiles.length > 0) {
                scripts.push({
                    modName,
                    scripts: jsFiles
                });
            }
        }

        return scripts;
    }

    /**
     * Get client-side stylesheet paths for all mods that have public CSS
     * @returns {Array} Array of {modName, styles} objects
     */
    getModClientStyles() {
        const styles = [];

        for (const [modName, modInfo] of this.loadedMods) {
            const cssDir = path.join(modInfo.dir, 'public', 'css');
            if (!fs.existsSync(cssDir)) {
                continue;
            }

            const cssFiles = fs.readdirSync(cssDir)
                .filter(f => f.endsWith('.css'))
                .map(f => `/mods/${modName}/css/${f}`);

            if (cssFiles.length > 0) {
                styles.push({
                    modName,
                    styles: cssFiles
                });
            }
        }

        return styles;
    }
}

module.exports = ModLoader;
