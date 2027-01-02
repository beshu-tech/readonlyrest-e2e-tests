import { kibanaVersion } from '../support/helpers';
import { itOnKibana } from '../support/helpers/itOnKibana';
import { Login } from '../support/page-objects/Login';
import { Observability } from '../support/page-objects/Observability';
import { PromptPage, RoMessages } from '../support/page-objects/RoMessages';
import { RorMenu } from '../support/page-objects/RorMenu';
import { Settings } from '../support/page-objects/Settings';

const WRITE_ACTIONS = kibanaVersion.gte('9.0.0')
  ? [{ message: /Welcome to Observability/, action: 'Add data' }]
  : [
      { message: /No alerts found/, action: 'Create rule' },
      { message: /centralized log monitoring/, action: 'Install Filebeat' }
    ];

const PROMPT_PAGES: PromptPage[] = [
  { path: 'slos', message: /Track and deliver on your SLOs/ },
  { path: 'observability/cases', message: /No cases to display/ },
  { path: 'dev_tools', hash: '#/console', message: /Enter a new request/ },
  { path: 'osquery', message: /Add Osquery Manager/ },
  ...(kibanaVersion.gte('9.0.0')
    ? [
        { path: 'observability/overview', message: /Welcome to Observability/ },
        { path: 'apm/services', message: /Monitor your applications/ },
        { path: 'metrics/inventory', message: /Add metrics data/ },
        { path: 'metrics/hosts', message: /Detect and resolve problems with your hosts/ },
        { path: 'synthetics', message: /Get started with synthetic monitoring/ },
        { path: 'dashboards', hash: '#/view/does-not-exist', message: /Dashboard not found/ }
      ]
    : [{ path: 'observability/overview', message: /centralized log monitoring/ }])
];

const ALLOWED_ACTIONS = [/^View available dashboards$/];

// The check opens up to 10 pages, so it runs only for a Kibana minor that can bring new prompts.
const CHECK_PROMPT_ACTIONS = kibanaVersion.gte('8.19.0') && `${Cypress.env('checkPromptActions')}` === 'true';

const loginAsRo = () => {
  Settings.setSettingsData('roSettings.yaml');
  Login.initialization();
  RorMenu.changeTenancy('template');
};

describe('Ro messages', () => {
  afterEach(() => {
    Settings.restoreDefaultSettings();
  });

  it('should show the message of an application that does not exist', () => {
    loginAsRo();
    RoMessages.openAsRo('does_not_exist');
    RoMessages.verifyMessageShown(/Application Not Found|Application unavailable/);
  });

  itOnKibana('>=8.0.0', 'should show the Observability prompts without their write actions', () => {
    Settings.setSettingsData('roObservabilitySettings.yaml');
    Observability.deleteApmData();
    Login.initialization();
    RoMessages.visitApp('observability/overview');
    WRITE_ACTIONS.forEach(({ message, action }) => RoMessages.verifyPromptAction(message, action, true));

    RoMessages.visitApp('home');
    RorMenu.changeTenancy('template');
    RoMessages.openAsRo('observability/overview');
    WRITE_ACTIONS.forEach(({ message, action }) => RoMessages.verifyPromptAction(message, action, false));
  });

  (CHECK_PROMPT_ACTIONS ? it : it.skip)('should show only allowed actions in the prompts', () => {
    Settings.setSettingsData('roObservabilitySettings.yaml');
    Observability.deleteApmData();
    Login.initialization();
    RorMenu.changeTenancy('template');
    RoMessages.verifyOnlyAllowedActionsInPrompts(PROMPT_PAGES, ALLOWED_ACTIONS);
  });
});
