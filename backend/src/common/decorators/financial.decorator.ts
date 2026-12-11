import 'reflect-metadata';

const FINANCIAL_FIELDS_METADATA = Symbol('financial_fields_metadata');

export type FinancialFieldRuleMap = Record<string, string | string[]>;

export function Financial(permissionKey: string | string[]): PropertyDecorator {
  return (target: object, propertyKey: string | symbol) => {
    const existing: FinancialFieldRuleMap =
      Reflect.getOwnMetadata(FINANCIAL_FIELDS_METADATA, target) ?? {};
    const next: FinancialFieldRuleMap = {
      ...existing,
      [String(propertyKey)]: permissionKey,
    };
    Reflect.defineMetadata(FINANCIAL_FIELDS_METADATA, next, target);
  };
}

export function getFinancialFieldRules(instance: object): FinancialFieldRuleMap {
  const merged: FinancialFieldRuleMap = {};
  let proto = Object.getPrototypeOf(instance) as object | null;
  const chain: object[] = [];

  while (proto && proto !== Object.prototype) {
    chain.unshift(proto);
    proto = Object.getPrototypeOf(proto) as object | null;
  }

  for (const obj of chain) {
    const meta = Reflect.getOwnMetadata(FINANCIAL_FIELDS_METADATA, obj) as
      FinancialFieldRuleMap | undefined;
    if (meta) {
      Object.assign(merged, meta);
    }
  }

  return merged;
}
