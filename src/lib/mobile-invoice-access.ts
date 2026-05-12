export function getMobileInvoicesFeatureBlock(moduleAccess: { invoicesEnabled?: boolean | null }) {
  if (moduleAccess.invoicesEnabled === false) {
    return {
      status: 404,
      error: "Invoices are not available",
    }
  }

  return null
}
