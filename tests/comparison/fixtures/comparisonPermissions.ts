export function usePermissions() {
  return {
    canEditModule: () => true,
    canViewModule: (module: string) => module !== "ai-chat" || sessionStorage.getItem("fixtureFeedback") !== "false",
  };
}
