// Every text a user reads. Files are split by area (to avoid edit conflicts)
// but keys are flat and global; a unit test refuses a key defined twice.
import arActions from './ar/actions.json';
import arAdmin from './ar/admin.json';
import arAi from './ar/ai.json';
import arAuth from './ar/auth.json';
import arBriefs from './ar/briefs.json';
import arCase from './ar/case.json';
import arCaseActions from './ar/case-actions.json';
import arCommon from './ar/common.json';
import arComponents from './ar/components.json';
import arDashboard from './ar/dashboard.json';
import arDemo from './ar/demo.json';
import arErrors from './ar/errors.json';
import arExchange from './ar/exchange.json';
import arExpert from './ar/expert.json';
import arFiling from './ar/filing.json';
import arHearingDecisions from './ar/hearing-decisions.json';
import arHearingMinutes from './ar/hearing-minutes.json';
import arInvestigations from './ar/investigations.json';
import arMessages from './ar/messages.json';
import arOffices from './ar/offices.json';
import arPublic from './ar/public.json';
import arRoles from './ar/roles.json';
import arSpace from './ar/space.json';
import arSpaceTools from './ar/space-tools.json';
import arSpaceToolsUi from './ar/space-tools-ui.json';
import frCommon from './fr/common.json';
import zghCommon from './zgh/common.json';
import type { Locale } from '../locales';

export type Messages = Readonly<Record<string, string>>;

export const AR_FILES: Readonly<Record<string, Messages>> = {
  actions: arActions,
  admin: arAdmin,
  ai: arAi,
  auth: arAuth,
  briefs: arBriefs,
  case: arCase,
  'case-actions': arCaseActions,
  common: arCommon,
  components: arComponents,
  dashboard: arDashboard,
  demo: arDemo,
  errors: arErrors,
  exchange: arExchange,
  expert: arExpert,
  filing: arFiling,
  'hearing-decisions': arHearingDecisions,
  'hearing-minutes': arHearingMinutes,
  investigations: arInvestigations,
  messages: arMessages,
  offices: arOffices,
  public: arPublic,
  roles: arRoles,
  space: arSpace,
  'space-tools': arSpaceTools,
  'space-tools-ui': arSpaceToolsUi,
};

export const MESSAGES: Readonly<Record<Locale, Messages>> = {
  ar: Object.assign({}, ...Object.values(AR_FILES)) as Messages,
  fr: frCommon,
  zgh: zghCommon,
};
