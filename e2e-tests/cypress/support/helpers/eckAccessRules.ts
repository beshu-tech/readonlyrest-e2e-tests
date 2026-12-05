import { dump, load } from 'js-yaml';

interface RorSettings {
  readonlyrest: {
    access_control_rules: unknown[];
  };
}

// On ECK the operator and Kibana reach ES with internal users and a service account token.
// ROR must allow them, or the pods fail their health probes.
export function withEckAccessRules(settingsYaml: string, eckRulesYaml: string): string {
  const settings = load(settingsYaml) as RorSettings;
  const rules = settings?.readonlyrest?.access_control_rules;
  if (!Array.isArray(rules)) {
    throw new Error('The settings have no readonlyrest.access_control_rules list');
  }
  const eckRules = load(eckRulesYaml);
  if (!Array.isArray(eckRules)) {
    throw new Error('The ECK access rules are not a list');
  }
  settings.readonlyrest.access_control_rules = [...eckRules, ...rules];
  return dump(settings, { noRefs: true });
}
