import { useMutation, useQueryClient } from "@tanstack/react-query";

import {
  getAdminSettingsQueryKey,
  updateAdminSettingsMutation,
} from "@/api/generated/@tanstack/react-query.gen";
import { metaQueryOptions } from "@/api/meta";

/**
 * The mutation that saves instance settings, then writes the settings that
 * the API answers into the cache, and reads the metadata of the server
 * again, which gives the default language of the instance to every page.
 */
export function useSaveSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    ...updateAdminSettingsMutation(),
    onSuccess: (settings) => {
      queryClient.setQueryData(getAdminSettingsQueryKey(), settings);
      void queryClient.invalidateQueries({
        queryKey: metaQueryOptions().queryKey,
      });
    },
  });
}
