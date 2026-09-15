export async function completeAccountDeletion(
  deleteAccount: () => Promise<{ success: boolean; deletedAt?: string }>,
  signOut: () => Promise<void>,
) {
  const result = await deleteAccount()
  if (!result.success || !result.deletedAt) throw new Error("Account deletion could not be confirmed. Please contact the studio if the problem continues.")
  await signOut()
}
