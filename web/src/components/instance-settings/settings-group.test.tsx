import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import type { InstanceSettingsGroup } from "@/api/generated";
import {
  type SettingField,
  SettingsGroup,
} from "@/components/instance-settings/settings-group";
import { fakeInstanceSettings } from "@/test/instance-settings";

/**
 * A group other than the general one, as the map group of a later feature
 * could send it: a basemap mode that the environment sets, and a style URL
 * that an admin stored.
 */
const mapGroup: InstanceSettingsGroup = {
  key: "map",
  settings: [
    {
      key: "map_mode",
      value: "self-hosted",
      origin: "environment",
      variable: "VERVE_MAP_MODE",
    },
    {
      key: "map_style_url",
      value: "https://tiles.example.com/style.json",
      origin: "admin",
    },
  ],
};

/** A text control, as a group of a later feature could give its settings. */
function textField(label: string): SettingField {
  return {
    label,
    control: ({ label: name, value, onChange }) => (
      <label>
        {name}
        <input
          value={value}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      </label>
    ),
  };
}

/** Renders the map group with a control for each of its settings. */
function renderMapGroup() {
  const bodies = fakeInstanceSettings({ groups: [mapGroup] });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <SettingsGroup
        group={mapGroup}
        title="Map"
        fields={{
          map_mode: textField("Basemap"),
          map_style_url: textField("Style URL"),
        }}
      />
    </QueryClientProvider>,
  );
  return { bodies, form: screen.getByRole("form", { name: "Map" }) };
}

describe("settings group", () => {
  it("given a group other than the general one and a setting that the environment sets, then it shows read only with the name of its variable, whatever its control", () => {
    const { form } = renderMapGroup();

    const mode = within(form).getByRole("textbox", { name: "Basemap" });

    expect(mode).toHaveValue("self-hosted");
    expect(mode).toHaveAttribute("readonly");
    expect(mode).toHaveAccessibleDescription(
      "Set by VERVE_MAP_MODE. Change it in the configuration of the server, then restart Verve.",
    );
  });

  it("given a group other than the general one, when the admin changes a setting and saves, then the group sends the settings that it can change, without the one of the environment", async () => {
    const user = userEvent.setup();
    const { bodies, form } = renderMapGroup();
    const styleURL = within(form).getByRole("textbox", { name: "Style URL" });

    await user.clear(styleURL);
    await user.type(styleURL, "https://maps.example.org/style.json");
    await user.click(within(form).getByRole("button", { name: "Save" }));

    expect(await within(form).findByRole("status")).toHaveTextContent(
      "Settings saved.",
    );
    expect(bodies).toEqual([
      { map_style_url: "https://maps.example.org/style.json" },
    ]);
  });
});
