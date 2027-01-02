import { kibanaVersion } from '../support/helpers';
import { adminCredentials } from '../support/helpers/credentials';
import { itOnKibana } from '../support/helpers/itOnKibana';
import { kbnApiClient } from '../support/helpers/KbnApiClient';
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
        { path: 'synthetics', message: /Get started with synthetic monitoring|No monitors found/ },
        { path: 'dashboards', hash: '#/view/does-not-exist', message: /Dashboard not found/ }
      ]
    : [{ path: 'observability/overview', message: /centralized log monitoring/ }])
];

const ALLOWED_ACTIONS = [/^View available dashboards$/, /^Clear filters$/];

// The check opens up to 10 pages, so it runs only for a Kibana minor that can bring new prompts.
const CHECK_PROMPT_ACTIONS = kibanaVersion.gte('8.19.0') && `${Cypress.env('checkPromptActions')}` === 'true';

const TENANCY = 'template_group';
const ECOMMERCE_DASHBOARD_ID = '722b74f0-b882-11e8-a6d9-e546fe2bba5f';
const ECOMMERCE_DATA_VIEW = { type: 'index-pattern', id: 'ff959d40-b880-11e8-a6d9-e546fe2bba5f' };
const SPARE_DATA_VIEW = { type: 'index-pattern', id: 'ro-messages-spare' };

// The Lucene query "a:[" has no valid syntax, so Elasticsearch rejects the search.
const INVALID_SEARCH =
  `#/?_g=(time:(from:now-7d,to:now))&_a=(dataSource:(dataViewId:'${ECOMMERCE_DATA_VIEW.id}',type:dataView),` +
  `index:'${ECOMMERCE_DATA_VIEW.id}',query:(language:lucene,query:'a:%5B'))`;

// Kibana 7.17 does not open a dashboard when the tenancy has no data view, so a spare one stays.
const loadEcommerceWithoutItsDataView = () => {
  kbnApiClient.loadSampleData('ecommerce', adminCredentials, TENANCY);
  kbnApiClient.createIndexPattern(
    SPARE_DATA_VIEW.id,
    { title: 'kibana_sample_data_ecommerce*', timeFieldName: 'order_date' },
    adminCredentials,
    TENANCY
  );
  kbnApiClient.deleteSavedObject(ECOMMERCE_DATA_VIEW, adminCredentials, TENANCY);
};

// Kibana reads the missing data view in calls that nothing awaits. They surface as unhandled rejections,
// and the panel still shows its error. Maps does this in 7.17, and Lens in 8.19 and 9.6.
const ERRORS_WITHOUT_DATA_VIEW = [
  { range: '<8.0.0', text: `Unable to find Index pattern for id: ${ECOMMERCE_DATA_VIEW.id}` },
  { range: '>=8.19.0 <9.0.0 || >=9.6.0', text: "reading 'getFieldByName'" }
].filter(({ range }) => kibanaVersion.satisfies(range));

const ignoreErrorsWithoutDataView = () => {
  cy.on('uncaught:exception', (err, _runnable, promise) => {
    if (promise && ERRORS_WITHOUT_DATA_VIEW.some(({ text }) => err.message.includes(text))) {
      return false;
    }
  });
};

const loginAsRo = () => {
  Settings.setSettingsData('roSettings.yaml');
  Login.initialization();
  RorMenu.changeTenancy('template');
};

describe('Ro messages', () => {
  afterEach(() => {
    // The deletes need the write access of the default settings.
    Settings.restoreDefaultSettings();
    kbnApiClient.deleteSavedObjectIfPresent(SPARE_DATA_VIEW, adminCredentials, TENANCY);
    kbnApiClient.deleteSampleData('ecommerce', adminCredentials, TENANCY);
  });

  it('should show the message of an application that does not exist', () => {
    loginAsRo();
    RoMessages.openAsRo('does_not_exist');
    RoMessages.verifyMessageShown(/Application not found|Application unavailable/i);
  });

  it('should show the error of a dashboard panel without its data view', () => {
    ignoreErrorsWithoutDataView();
    loadEcommerceWithoutItsDataView();
    loginAsRo();
    RoMessages.openAsRo('dashboards', `#/view/${ECOMMERCE_DASHBOARD_ID}?_g=(time:(from:now-7d,to:now))`);
    RoMessages.verifyMessageShown(/index pattern|data view/i, '[data-test-subj="embeddablePanel"] .euiEmptyPrompt');
  });

  itOnKibana('>=8.0.0', 'should show the error of a failed Discover search', () => {
    kbnApiClient.loadSampleData('ecommerce', adminCredentials, TENANCY);
    loginAsRo();
    RoMessages.openAsRo('discover', INVALID_SEARCH);
    RoMessages.verifyMessageShown(/Cannot retrieve search results/);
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
