// Every data file the decision code reads, in one place.
// The files are imported, so they travel with the build (dist/data) and with any bundle.
import rangesJson from '../data/ranges.json' with { type: 'json' };
import colorsJson from '../data/colors.json' with { type: 'json' };
import filterJson from '../data/filter.json' with { type: 'json' };
import pricesJson from '../data/prices.json' with { type: 'json' };
import jumpJson from '../data/jump.json' with { type: 'json' };
import budgetsJson from '../data/budgets.json' with { type: 'json' };
import sorterRulesJson from '../data/sorter-rules.json' with { type: 'json' };
import sorterExamplesJson from '../data/sorter-examples.json' with { type: 'json' };
import sentenceRulesJson from '../data/sentence-rules.json' with { type: 'json' };
import sentenceRulesMoreJson from '../data/sentence-rules-more.json' with { type: 'json' };
import ordersJson from '../data/orders.json' with { type: 'json' };
import openerWordsJson from '../data/opener-words.json' with { type: 'json' };
import childwordsJson from '../data/childwords.json' with { type: 'json' };
import consentJson from '../data/consent-v1.json' with { type: 'json' };

/** Ranges of the settings schema. Source: the kit spec section 3.1. */
export const RANGES = rangesJson;
/** The 24 named colours. Source: the kit spec section 3.3. */
export const COLOR_DATA = colorsJson;
export const FILTER_DATA = filterJson;
export const PRICE_DATA = pricesJson;
export const JUMP_DATA = jumpJson;
export const BUDGET_DATA = budgetsJson;
export const SORTER_RULES = sorterRulesJson;
export const SORTER_EXAMPLES = sorterExamplesJson;
export const SENTENCE_RULES = sentenceRulesJson;
/** Sentence rules for weather, scenes, signs, timers, goals, pace and sound. Each row names its source. */
export const SENTENCE_RULES_MORE = sentenceRulesMoreJson;
export const ORDER_DATA = ordersJson;
export const OPENER_WORDS = openerWordsJson;
export const CHILD_WORDS = childwordsJson;
export const CONSENT_DATA = consentJson;
