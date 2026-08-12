export function registerContractSchemas(ajv, schemas) {
  for (const schema of schemas) {
    ajv.addSchema(schema);
  }

  for (const schema of schemas) {
    const validate = ajv.getSchema(schema.$id);
    if (!validate) {
      throw new Error(`Validator was not registered for ${String(schema.$id)}`);
    }
  }
}
