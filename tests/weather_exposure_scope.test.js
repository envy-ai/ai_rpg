const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const nunjucks = require('nunjucks');

const Location = require('../Location.js');
const Region = require('../Region.js');
const Globals = require('../Globals.js');

Globals.config = Globals.config || {};

function createRegion() {
    return new Region({
        id: `region_weather_scope_${Date.now()}_${Math.random()}`,
        name: 'Weather Scope Test Region',
        description: 'A region for testing weather exposure scopes.'
    });
}

function renderCurrentConditions(worldTime) {
    const source = fs.readFileSync(path.join(__dirname, '..', 'prompts', 'base-context.xml.njk'), 'utf8');
    const start = source.indexOf('<currentConditions>');
    const end = source.indexOf('</currentConditions>', start);
    if (start < 0 || end < 0) {
        throw new Error('Unable to locate currentConditions block in base-context.xml.njk');
    }
    const template = source.slice(start, end + '</currentConditions>'.length);
    const env = new nunjucks.Environment(new nunjucks.FileSystemLoader(path.join(__dirname, '..', 'prompts')), {
        autoescape: false,
        throwOnUndefined: false,
        trimBlocks: true,
        lstripBlocks: true
    });
    return env.renderString('{% from "_includes/base-context-macros.njk" import renderWorldTime, renderWeather, renderVehicle with context %}' + template, {
        worldTime,
        currentVehicle: null,
        npcs: [],
        party: []
    });
}

test('Location generationHints.hasWeather normalizes yes/no/sheltered and legacy outside/booleans', () => {
    const region = createRegion();

    const sheltered = new Location({
        id: `location_weather_scope_sheltered_${Date.now()}_${Math.random()}`,
        name: 'Windowed Gallery',
        description: 'A gallery with broad windows.',
        regionId: region.id,
        generationHints: {
            hasWeather: 'sheltered'
        }
    });
    assert.equal(sheltered.generationHints.hasWeather, 'sheltered');

    const legacyOutside = new Location({
        id: `location_weather_scope_legacy_outside_${Date.now()}_${Math.random()}`,
        name: 'Legacy Windowed Gallery',
        description: 'A gallery using the legacy weather-exposure value.',
        regionId: region.id,
        generationHints: {
            hasWeather: 'outside'
        }
    });
    assert.equal(legacyOutside.generationHints.hasWeather, 'sheltered');

    const legacyTrue = new Location({
        id: `location_weather_scope_true_${Date.now()}_${Math.random()}`,
        name: 'Courtyard',
        description: 'An exposed courtyard.',
        regionId: region.id,
        generationHints: {
            hasWeather: true
        }
    });
    assert.equal(legacyTrue.generationHints.hasWeather, 'yes');

    const legacyFalse = new Location({
        id: `location_weather_scope_false_${Date.now()}_${Math.random()}`,
        name: 'Deep Cellar',
        description: 'A cellar without windows.',
        regionId: region.id,
        generationHints: {
            hasWeather: false
        }
    });
    assert.equal(legacyFalse.generationHints.hasWeather, 'no');

    assert.throws(
        () => new Location({
            id: `location_weather_scope_invalid_${Date.now()}_${Math.random()}`,
            name: 'Invalid Weather Hint Room',
            description: 'A room with invalid weather metadata.',
            regionId: region.id,
            generationHints: {
                hasWeather: 'maybe'
            }
        }),
        /hasWeather must be "yes", "no", "sheltered".*legacy "outside"/
    );
});

test('Region XML location hasWeather accepts sheltered, legacy outside, and legacy booleans', () => {
    const region = Region.fromXMLSnippet(`
<region>
  <regionName>Weather Scope XML Region</regionName>
  <regionDescription>A region with mixed weather exposure.</regionDescription>
  <shortDescription>A mixed weather exposure test region.</shortDescription>
  <relativeLevel>1</relativeLevel>
  <weather><hasDynamicWeather>false</hasDynamicWeather></weather>
  <locations>
    <location>
      <name>Windowed Gallery</name>
      <description>Interior view of the storm.</description>
      <shortDescription>Windows show the weather outside.</shortDescription>
      <hasWeather>sheltered</hasWeather>
    </location>
    <location>
      <name>Legacy Windowed Gallery</name>
      <description>Interior view of the storm using the legacy value.</description>
      <shortDescription>Legacy windows show the weather outside.</shortDescription>
      <hasWeather>outside</hasWeather>
    </location>
    <location>
      <name>Open Yard</name>
      <description>Open to the sky.</description>
      <shortDescription>Open ground under the sky.</shortDescription>
      <hasWeather>true</hasWeather>
    </location>
    <location>
      <name>Sealed Vault</name>
      <description>Sealed from the outdoors.</description>
      <shortDescription>No weather reaches here.</shortDescription>
      <hasWeather>false</hasWeather>
    </location>
  </locations>
</region>`);

    assert.equal(region.locationBlueprints[0].hasWeather, 'sheltered');
    assert.equal(region.locationBlueprints[1].hasWeather, 'sheltered');
    assert.equal(region.locationBlueprints[2].hasWeather, 'yes');
    assert.equal(region.locationBlueprints[3].hasWeather, 'no');

    assert.throws(
        () => Region.fromXMLSnippet(`
<region>
  <regionName>Invalid Weather Scope XML Region</regionName>
  <regionDescription>A region with invalid weather exposure.</regionDescription>
  <shortDescription>An invalid weather exposure test region.</shortDescription>
  <relativeLevel>1</relativeLevel>
  <weather><hasDynamicWeather>false</hasDynamicWeather></weather>
  <locations>
    <location>
      <name>Impossible Room</name>
      <description>Invalid weather scope.</description>
      <shortDescription>Invalid weather scope.</shortDescription>
      <hasWeather>maybe</hasWeather>
    </location>
  </locations>
</region>`),
        /hasWeather must be "yes", "no", "sheltered".*legacy "outside"/
    );
});

test('generated location parsers can require an explicit weather exposure scope', () => {
    assert.throws(
        () => Location.fromXMLSnippet(`
<location>
  <name>Generated Sealed Room</name>
  <description>An enclosed room.</description>
  <shortDescription>A sealed generated room.</shortDescription>
  <relativeLevel>0</relativeLevel>
</location>`, { requireHasWeather: true }),
        /missing required <hasWeather>/
    );

    assert.throws(
        () => Region.fromXMLSnippet(`
<region>
  <regionName>Generated Interior</regionName>
  <regionDescription>An enclosed generated region.</regionDescription>
  <shortDescription>An enclosed generated region.</shortDescription>
  <relativeLevel>1</relativeLevel>
  <weather><hasDynamicWeather>false</hasDynamicWeather></weather>
  <locations>
    <location>
      <name>Generated Sealed Room</name>
      <description>An enclosed room.</description>
      <shortDescription>A sealed generated room.</shortDescription>
    </location>
  </locations>
</region>`, { requireLocationHasWeather: true }),
        /missing required <hasWeather>/
    );
});

test('base context renders weatherOutside for sheltered weather', () => {
    const rendered = renderCurrentConditions({
        dateLabel: '1 Spring',
        timeLabel: '11:30 PM',
        segment: 'night',
        season: 'Spring',
        lighting: 'Moonlit night',
        lightLevelDescription: 'Moonlit night',
        hasLocalWeather: true,
        weatherScope: 'sheltered',
        weatherName: 'Rain',
        weatherDescription: 'Rain streaks the window.'
    });

    assert.match(rendered, /<weatherOutside>/);
    assert.match(rendered, /<name>Rain<\/name>/);
    assert.doesNotMatch(rendered, /<weather>\s*<name>Rain<\/name>/);
});
