import { firms } from './firms.js';
import { goes } from './goes.js';
import { nws } from './nws.js';
import { eccc } from './eccc.js';
import { aqhi } from './aqhi.js';
import { airnow } from './airnow.js';
import { hms } from './hms.js';
import { cwfis } from './cwfis.js';
import { wfigs } from './wfigs.js';
import { nifc } from './nifc.js';
import { bcws } from './bcws.js';

// Order = order in the bundle's `sources` block.
export const ADAPTERS = [nws, firms, hms, airnow, wfigs, nifc, eccc, cwfis, aqhi, bcws, goes];
export const BY_COUNTRY = { US: ['nws', 'firms', 'hms', 'airnow', 'wfigs', 'nifc', 'goes'], CA: ['eccc', 'cwfis', 'firms', 'hms', 'aqhi', 'bcws', 'goes'] };
