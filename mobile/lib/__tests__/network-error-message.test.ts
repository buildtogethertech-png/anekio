import { networkErrorMessage } from "../api";

describe("networkErrorMessage", () => {
  it("tells real users to check their internet", () => {
    expect(networkErrorMessage("https://app.anekio.com/api/v1/login")).toBe("No internet connection. Check your mobile data or Wi-Fi and try again.");
  });
  it("keeps the setup hint for a local dev server", () => {
    expect(networkErrorMessage("http://192.168.1.5:8081/api/v1/login")).toContain("npm run api");
  });
});
