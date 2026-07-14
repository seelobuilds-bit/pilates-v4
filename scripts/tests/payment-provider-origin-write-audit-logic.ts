import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import ts from "typescript"

type PaymentDelegate = "payment" | "paymentRefund"
type PaymentWriteMethod = "create" | "upsert"

type PaymentWrite = {
  descriptor: string
  file: string
  line: number
  model: PaymentDelegate
  method: PaymentWriteMethod
  sourceFile: ts.SourceFile
  createData: ts.ObjectLiteralExpression
}

const root = process.cwd()

function walkTypeScript(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolute = path.join(directory, entry.name)
    if (entry.isDirectory()) return walkTypeScript(absolute)
    if (!entry.name.endsWith(".ts") && !entry.name.endsWith(".tsx")) return []
    return [path.relative(root, absolute).split(path.sep).join("/")]
  }).sort()
}

function unwrapExpression(expression: ts.Expression): ts.Expression {
  let current = expression
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isTypeAssertionExpression(current) ||
    ts.isSatisfiesExpression(current)
  ) {
    current = current.expression
  }
  return current
}

function propertyName(property: ts.ObjectLiteralElementLike, sourceFile: ts.SourceFile) {
  if (!property.name) return null
  if (
    ts.isIdentifier(property.name) ||
    ts.isStringLiteral(property.name) ||
    ts.isNumericLiteral(property.name)
  ) {
    return property.name.text
  }
  return property.name.getText(sourceFile)
}

function findProperty(
  object: ts.ObjectLiteralExpression,
  name: string,
  sourceFile: ts.SourceFile
) {
  return object.properties.find((property) => propertyName(property, sourceFile) === name)
}

function propertyValueText(write: PaymentWrite, name: string) {
  const property = findProperty(write.createData, name, write.sourceFile)
  assert.ok(
    property,
    `${write.descriptor} (${write.file}:${write.line}) must explicitly persist ${name}`
  )
  if (ts.isPropertyAssignment(property)) return property.initializer.getText(write.sourceFile)
  if (ts.isShorthandPropertyAssignment(property)) return property.name.getText(write.sourceFile)
  assert.fail(`${write.descriptor} must use a direct ${name} property`)
}

function collectPaymentWrites() {
  const writes: Omit<PaymentWrite, "descriptor">[] = []
  for (const file of walkTypeScript(path.join(root, "src"))) {
    const source = fs.readFileSync(path.join(root, file), "utf8")
    const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
    const visit = (node: ts.Node) => {
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        (node.expression.name.text === "create" || node.expression.name.text === "upsert") &&
        ts.isPropertyAccessExpression(node.expression.expression) &&
        (node.expression.expression.name.text === "payment" ||
          node.expression.expression.name.text === "paymentRefund")
      ) {
        const model = node.expression.expression.name.text as PaymentDelegate
        const method = node.expression.name.text as PaymentWriteMethod
        const argument = node.arguments[0] && unwrapExpression(node.arguments[0])
        assert.ok(
          argument && ts.isObjectLiteralExpression(argument),
          `${file} Payment ${method} must use an auditable object literal`
        )
        const createProperty = findProperty(
          argument,
          method === "create" ? "data" : "create",
          sourceFile
        )
        assert.ok(
          createProperty && ts.isPropertyAssignment(createProperty),
          `${file} Payment ${method} must expose its create data as an object property`
        )
        const createData = unwrapExpression(createProperty.initializer)
        assert.ok(
          ts.isObjectLiteralExpression(createData),
          `${file} Payment ${method} create data must remain statically auditable`
        )
        writes.push({
          file,
          line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1,
          model,
          method,
          sourceFile,
          createData,
        })
      }
      ts.forEachChild(node, visit)
    }
    visit(sourceFile)
  }

  const occurrence = new Map<string, number>()
  return writes
    .sort((left, right) => left.file.localeCompare(right.file) || left.line - right.line)
    .map((write): PaymentWrite => {
      const key = `${write.file}:${write.model}.${write.method}`
      const ordinal = (occurrence.get(key) || 0) + 1
      occurrence.set(key, ordinal)
      return { ...write, descriptor: `${key}[${ordinal}]` }
    })
}

const expectedWrites = [
  "src/app/api/booking/[subdomain]/checkout/route.ts:payment.create[1]",
  "src/app/api/booking/[subdomain]/create-credit-purchase-intent/route.ts:payment.create[1]",
  "src/app/api/booking/[subdomain]/create-payment-intent/route.ts:payment.create[1]",
  "src/app/api/booking/[subdomain]/create-payment-intent/route.ts:payment.create[2]",
  "src/app/api/booking/[subdomain]/create-subscription-intent/route.ts:payment.create[1]",
  "src/app/api/booking/[subdomain]/store/checkout/route.ts:payment.create[1]",
  "src/app/api/booking/[subdomain]/vault/courses/[courseId]/payment-session/route.ts:payment.create[1]",
  "src/app/api/booking/[subdomain]/vault/courses/[courseId]/payment-session/route.ts:payment.create[2]",
  "src/app/api/mobile/payments/route.ts:payment.create[1]",
  "src/app/api/mobile/payments/route.ts:payment.create[2]",
  "src/app/api/mobile/payments/route.ts:payment.create[3]",
  "src/app/api/mobile/schedule/book/route.ts:payment.create[1]",
  "src/app/api/mobile/schedule/book/route.ts:payment.create[2]",
  "src/app/api/mobile/schedule/book/route.ts:payment.create[3]",
  "src/app/api/mobile/schedule/book/route.ts:payment.create[4]",
  "src/app/api/mobile/schedule/book/route.ts:payment.create[5]",
  "src/app/api/studio/clients/[clientId]/store-purchases/route.ts:payment.create[1]",
  "src/app/api/studio/stripe/charge/route.ts:payment.create[1]",
  "src/app/api/studio/stripe/charge/route.ts:payment.create[2]",
  "src/app/api/studio/stripe/charge/route.ts:payment.upsert[1]",
  "src/app/api/webhooks/stripe/route.ts:payment.create[1]",
  "src/lib/client-booking-plans.ts:payment.create[1]",
  "src/lib/client-booking-plans.ts:payment.upsert[1]",
  "src/lib/payment-refund-service.ts:paymentRefund.create[1]",
  "src/lib/payment-refund-service.ts:paymentRefund.create[2]",
  "src/lib/payment-refund-service.ts:paymentRefund.create[3]",
  "src/lib/payment-refund-service.ts:paymentRefund.create[4]",
  "src/lib/provider-off-session-payments.ts:payment.create[1]",
  "src/lib/ryft-payment-service.ts:payment.create[1]",
  "src/lib/staff-class-booking.ts:payment.create[1]",
] as const

const writes = collectPaymentWrites()
assert.deepEqual(
  writes.map((write) => write.descriptor).sort(),
  [...expectedWrites].sort(),
  "every Payment and PaymentRefund create path must be deliberately enumerated"
)

for (const write of writes) {
  propertyValueText(write, "provider")
  propertyValueText(write, "providerAccountScopeId")
}

const byDescriptor = new Map(writes.map((write) => [write.descriptor, write]))
const requiredWrite = (descriptor: (typeof expectedWrites)[number]) => {
  const write = byDescriptor.get(descriptor)
  assert.ok(write, `missing audited write ${descriptor}`)
  return write
}

assert.equal(
  propertyValueText(
    requiredWrite("src/lib/ryft-payment-service.ts:payment.create[1]"),
    "provider"
  ),
  "PAYMENT_PROVIDER_RYFT"
)
assert.equal(
  propertyValueText(
    requiredWrite("src/lib/ryft-payment-service.ts:payment.create[1]"),
    "providerAccountScopeId"
  ),
  "input.route.accountScopeId"
)
assert.equal(
  propertyValueText(
    requiredWrite("src/lib/provider-off-session-payments.ts:payment.create[1]"),
    "provider"
  ),
  '"RYFT"'
)
assert.equal(
  propertyValueText(
    requiredWrite("src/app/api/webhooks/stripe/route.ts:payment.create[1]"),
    "provider"
  ),
  '"STRIPE"'
)
assert.equal(
  propertyValueText(
    requiredWrite("src/app/api/webhooks/stripe/route.ts:payment.create[1]"),
    "providerAccountScopeId"
  ),
  "context.accountScopeId"
)
assert.equal(
  propertyValueText(
    requiredWrite("src/lib/payment-refund-service.ts:paymentRefund.create[1]"),
    "provider"
  ),
  '"STRIPE"'
)
assert.equal(
  propertyValueText(
    requiredWrite("src/lib/payment-refund-service.ts:paymentRefund.create[3]"),
    "provider"
  ),
  '"RYFT"'
)

console.log(`Payment provider-origin write audit passed (${writes.length} write blocks)`)
