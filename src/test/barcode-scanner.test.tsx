import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const camera = vi.hoisted(() => ({
  instances: [] as Array<{
    isScanning: boolean;
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    clear: ReturnType<typeof vi.fn>;
    decode?: (text: string) => void;
  }>,
  startResult: null as Promise<unknown> | null,
}));

vi.mock("html5-qrcode", () => ({
  Html5Qrcode: class {
    isScanning = false;
    decode?: (text: string) => void;
    start = vi.fn(async (_camera, _config, decode: (text: string) => void) => {
      this.decode = decode;
      await camera.startResult;
      this.isScanning = true;
    });
    stop = vi.fn(async () => {
      this.isScanning = false;
    });
    clear = vi.fn();
    constructor() {
      camera.instances.push(this);
    }
  },
}));

import { BarcodeScanner } from "@/components/BarcodeScanner";

function openScanner() {
  fireEvent.click(screen.getByRole("button", { name: "مسح الباركود" }));
}

describe("camera barcode scanner", () => {
  beforeEach(() => {
    camera.instances = [];
    camera.startResult = Promise.resolve();
  });

  it("delivers a scan once, closes and releases the camera", async () => {
    const onDetected = vi.fn();
    render(<BarcodeScanner onDetected={onDetected} />);
    openScanner();
    await waitFor(() => expect(camera.instances[0]?.isScanning).toBe(true));
    act(() => {
      camera.instances[0]!.decode!(" 12345 ");
      camera.instances[0]!.decode!("12345");
    });
    expect(onDetected).toHaveBeenCalledOnce();
    expect(onDetected).toHaveBeenCalledWith("12345");
    await waitFor(() => expect(camera.instances[0]!.stop).toHaveBeenCalledOnce());
  });

  it("waits for a pending camera request to stop before reopening", async () => {
    let resolveStart!: () => void;
    camera.startResult = new Promise<void>((resolve) => {
      resolveStart = resolve;
    });
    render(<BarcodeScanner onDetected={vi.fn()} />);
    openScanner();
    await waitFor(() => expect(camera.instances[0]?.start).toHaveBeenCalledOnce());
    fireEvent.click(
      within(screen.getByRole("dialog")).getAllByRole("button", { name: "إغلاق" })[0]!,
    );
    openScanner();
    expect(camera.instances).toHaveLength(1);
    await act(async () => resolveStart());
    await waitFor(() => expect(camera.instances).toHaveLength(2));
    expect(camera.instances[0]!.stop).toHaveBeenCalledOnce();
    expect(camera.instances[0]!.clear).toHaveBeenCalledOnce();
  });

  it("explains denied permission and permits another attempt", async () => {
    camera.startResult = Promise.reject(new Error("NotAllowedError: Permission denied"));
    render(<BarcodeScanner onDetected={vi.fn()} />);
    openScanner();
    expect(await screen.findByRole("alert")).toHaveTextContent("تم رفض إذن الكاميرا");
    fireEvent.click(
      within(screen.getByRole("dialog")).getAllByRole("button", { name: "إغلاق" })[0]!,
    );
    camera.startResult = Promise.resolve();
    openScanner();
    await waitFor(() => expect(camera.instances[1]?.isScanning).toBe(true));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
