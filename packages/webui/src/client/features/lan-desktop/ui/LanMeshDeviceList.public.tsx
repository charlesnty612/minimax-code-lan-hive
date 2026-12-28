// Published LAN Mesh device list for Settings ("远程与蜂巢"), Remote, and Rail.
// Uses shared UI primitives only; renders null in rail mode when disabled.

import { useEffect, useState, useSyncExternalStore, type ReactElement } from "react";
import { QRCodeSVG } from "qrcode.react";
import { IconDeviceDesktop, IconQrcode, IconRefresh } from "@tabler/icons-react";
import { useWebuiLanDesktopOwner } from "../../../bindings/lan-desktop-owner-context.js";
import { WebuiButton } from "../../../ui/button.js";
import { ToggleSwitch } from "../../../ui/ToggleSwitch.js";
import { WebuiTextInput } from "../../../ui/field.js";
import { WebuiDisclosure } from "../../../ui/page.js";
import { FeedbackEmpty } from "../../../ui/feedback.js";
import { WebuiInline, WebuiStack } from "../../../ui/layout-primitives.js";
import { useWebuiToastError, useWebuiToastSuccess } from "../../../ui/toast.js";
import {
  lanPairStatusLabel,
  lanPlatformLabel,
} from "../projection/lan-desktop-view.js";

export interface LanMeshDeviceListProps {
  readonly variant: "settings" | "panel" | "rail";
  readonly onOpenDesktop?: (deviceId: string, deviceName: string) => void;
}

export function LanMeshDeviceList({
  variant,
  onOpenDesktop,
}: LanMeshDeviceListProps): ReactElement | null {
  const owner = useWebuiLanDesktopOwner();
  const [qrOpen, setQrOpen] = useState(false);
  const [qrPayloadInput, setQrPayloadInput] = useState("");
  const [lastSuccess, setLastSuccess] = useState<string | undefined>();
  const [lastError, setLastError] = useState<string | undefined>();

  useWebuiToastSuccess(lastSuccess, { testId: "lan-mesh-toast-success" });
  useWebuiToastError(lastError, { testId: "lan-mesh-toast-error" });

  const snapshot = useSyncExternalStore(
    owner ? owner.subscribe : () => () => undefined,
    owner
      ? owner.getSnapshot
      : () => ({ status: "unavailable" as const, devices: [], pendingRequests: [] }),
    owner
      ? owner.getSnapshot
      : () => ({ status: "unavailable" as const, devices: [], pendingRequests: [] }),
  );

  useEffect(() => {
    if (!owner) return;
    void owner.load();
  }, [owner]);

  useEffect(() => {
    if (!owner || !snapshot.settings?.enabled) return;
    const timer = setInterval(() => {
      void owner.refreshDevices();
    }, 5_000);
    return () => clearInterval(timer);
  }, [owner, snapshot.settings?.enabled]);

  if (!owner) {
    return variant === "rail" ? null : (
      <FeedbackEmpty title="当前宿主未接入局域网蜂巢服务。" />
    );
  }

  const enabled = snapshot.settings?.enabled === true;

  if (variant === "rail") {
    if (!enabled) return null;
    const visibleDevices = [
      ...(snapshot.localDevice ? [snapshot.localDevice] : []),
      ...snapshot.devices.filter((d) => d.online || d.paired),
    ];
    if (visibleDevices.length === 0) return null;
    return (
      <div className="webui-lan-rail-section" data-testid="lan-mesh-rail-devices">
        <div className="webui-lan-rail-label">局域网设备</div>
        {visibleDevices.map((device) => (
          <WebuiButton
            key={device.deviceId}
            variant="plain"
            size="compact"
            className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] text-text_default_secondary hover:bg-bg_interaction_tertiary_hover"
            data-testid={`lan-mesh-rail-device-${device.deviceId}`}
            onClick={() => onOpenDesktop?.(device.deviceId, device.deviceName)}
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <IconDeviceDesktop aria-hidden="true" size={14} stroke={1.7} />
              <span className="truncate">
                {device.isLocal ? `${device.deviceName} (本机)` : device.deviceName}
              </span>
            </span>
            <span className="shrink-0 text-[10px] text-text_default_tertiary">
              {device.online ? "在线" : "离线"}
            </span>
          </WebuiButton>
        ))}
      </div>
    );
  }

  const runAction = async (
    action: () => Promise<{ readonly ok: boolean; readonly message?: string }>,
  ): Promise<void> => {
    setLastSuccess(undefined);
    setLastError(undefined);
    const result = await action();
    if (result.ok) {
      if (result.message) setLastSuccess(result.message);
    } else {
      setLastError(result.message ?? "操作失败");
    }
  };

  return (
    <div className="webui-lan-mesh-panel" data-testid="lan-mesh-panel">
      <div className="webui-lan-mesh-header">
        <div>
          <h3 className="webui-lan-mesh-title">同账号局域网虚拟桌面与蜂巢协同</h3>
          <p className="webui-lan-mesh-desc">
            仅在 RFC1918 私网内广播账号哈希指纹（绝不发送明文账号或 Token），支持一键/扫码 X25519 + AES-256-GCM 加密配对。
          </p>
        </div>
        <WebuiInline gap="small" align="center">
          <ToggleSwitch
            checked={enabled}
            disabled={snapshot.busy || snapshot.settings?.envForced === true}
            label="启用局域网虚拟桌面与蜂巢协同"
            onChange={(next) => {
              void runAction(() => owner.setEnabled(next));
            }}
          />
        </WebuiInline>
      </div>

      {!enabled ? (
        <FeedbackEmpty
          title="默认关闭（零端口、零后台开销）"
          description="开启后将自动发现同一 MiniMax 账号下的局域网设备。"
        />
      ) : (
        <WebuiStack gap="medium">
          <WebuiInline gap="small" align="center" justify="between">
            <span className="webui-lan-mesh-row-sub">
              本机：{snapshot.settings?.deviceName ?? "本机"} ·{" "}
              {lanPlatformLabel(snapshot.settings?.platform ?? "unknown")}
              {snapshot.settings?.accountSignedIn
                ? ` · 账号指纹 ${snapshot.settings.accountHashPrefix ?? ""}`
                : " · 未登录账号（无法自动发现）"}
            </span>
            <WebuiInline gap="small">
              <WebuiButton
                variant="surface-quiet"
                size="compact"
                data-testid="lan-mesh-refresh"
                onClick={() => void owner.refreshDevices()}
              >
                <IconRefresh aria-hidden="true" size={14} stroke={1.7} />
                刷新
              </WebuiButton>
              <WebuiButton
                variant="surface-quiet"
                size="compact"
                data-testid="lan-mesh-toggle-qr"
                onClick={() => {
                  const next = !qrOpen;
                  setQrOpen(next);
                  if (next) void runAction(() => owner.generatePairingQr());
                }}
              >
                <IconQrcode aria-hidden="true" size={14} stroke={1.7} />
                扫码配对
              </WebuiButton>
              {snapshot.localDevice && onOpenDesktop ? (
                <WebuiButton
                  variant="surface-quiet"
                  size="compact"
                  data-testid="lan-mesh-open-local-desktop"
                  onClick={() =>
                    onOpenDesktop(
                      snapshot.localDevice!.deviceId,
                      snapshot.localDevice!.deviceName,
                    )
                  }
                >
                  <IconDeviceDesktop aria-hidden="true" size={14} stroke={1.7} />
                  打开本机桌面
                </WebuiButton>
              ) : null}
            </WebuiInline>
          </WebuiInline>

          <WebuiDisclosure open={qrOpen} axis="vertical">
            <div className="webui-lan-mesh-qr-box" data-testid="lan-mesh-qr-box">
              {snapshot.pairingQr ? (
                <div className="webui-lan-mesh-qr-code">
                  <QRCodeSVG value={snapshot.pairingQr.payload} size={128} />
                </div>
              ) : null}
              <div className="webui-lan-mesh-qr-meta">
                <div className="webui-lan-mesh-row-sub">
                  一次性配对码（5 分钟有效）：
                </div>
                <div className="webui-lan-mesh-code-text">
                  {snapshot.pairingQr?.pairingCode ?? "------"}
                </div>
                <WebuiInline gap="small">
                  <WebuiTextInput
                    className="min-w-0 flex-1"
                    value={qrPayloadInput}
                    aria-label="粘贴对方设备的配对二维码内容"
                    placeholder="粘贴对方设备的配对二维码内容 (JSON)"
                    data-testid="lan-mesh-qr-input"
                    onChange={(event) => setQrPayloadInput(event.currentTarget.value)}
                  />
                  <WebuiButton
                    variant="surface-quiet"
                    size="compact"
                    data-testid="lan-mesh-qr-submit"
                    disabled={!qrPayloadInput.trim()}
                    onClick={() => {
                      const payload = qrPayloadInput.trim();
                      setQrPayloadInput("");
                      void runAction(() => owner.requestPair({ qrPayload: payload }));
                    }}
                  >
                    扫码配对
                  </WebuiButton>
                </WebuiInline>
              </div>
            </div>
          </WebuiDisclosure>

          {snapshot.pendingRequests.length > 0 ? (
            <div className="webui-lan-mesh-list" data-testid="lan-mesh-pending-requests">
              {snapshot.pendingRequests.map((req) => (
                <div key={req.requestId} className="webui-lan-mesh-row">
                  <div className="webui-lan-mesh-row-meta">
                    <span className="webui-lan-mesh-row-name">
                      配对请求：{req.fromDeviceName}
                    </span>
                    <span className="webui-lan-mesh-row-sub">
                      {lanPlatformLabel(req.fromPlatform)} · {req.fromHost}:{req.fromPort}
                    </span>
                  </div>
                  <WebuiInline gap="small">
                    <WebuiButton
                      variant="surface-quiet"
                      size="compact"
                      onClick={() =>
                        void runAction(() =>
                          owner.respondPair({ requestId: req.requestId, approve: true }),
                        )
                      }
                    >
                      同意
                    </WebuiButton>
                    <WebuiButton
                      variant="quiet-action"
                      size="compact"
                      onClick={() =>
                        void runAction(() =>
                          owner.respondPair({ requestId: req.requestId, approve: false }),
                        )
                      }
                    >
                      拒绝
                    </WebuiButton>
                  </WebuiInline>
                </div>
              ))}
            </div>
          ) : null}

          {snapshot.devices.length === 0 ? (
            <FeedbackEmpty
              title="暂未发现其他同账号局域网设备"
              description="请确保局域网内另一台电脑开启了「远程与蜂巢」开关并登录了同一个 MiniMax 账号。"
            />
          ) : (
            <div className="webui-lan-mesh-list" data-testid="lan-mesh-device-list">
              {snapshot.devices.map((device) => (
                <div
                  key={device.deviceId}
                  className="webui-lan-mesh-row"
                  data-testid={`lan-mesh-device-${device.deviceId}`}
                >
                  <div className="webui-lan-mesh-row-meta">
                    <div className="webui-lan-mesh-row-name">
                      <IconDeviceDesktop aria-hidden="true" size={16} stroke={1.7} />
                      <span>{device.deviceName}</span>
                      <span
                        className={`webui-lan-mesh-badge${device.online ? " is-online" : ""}`}
                      >
                        {device.online ? "在线" : "离线"}
                      </span>
                      <span className="webui-lan-mesh-badge">
                        {lanPairStatusLabel(device.pairStatus)}
                      </span>
                    </div>
                    <span className="webui-lan-mesh-row-sub">
                      {lanPlatformLabel(device.platform)} · {device.host}:{device.port}
                    </span>
                  </div>
                  <WebuiInline gap="small">
                    {device.paired && onOpenDesktop ? (
                      <WebuiButton
                        variant="surface-quiet"
                        size="compact"
                        onClick={() => onOpenDesktop(device.deviceId, device.deviceName)}
                      >
                        查看桌面
                      </WebuiButton>
                    ) : null}
                    {!device.paired && device.pairStatus === "discovered" ? (
                      <WebuiButton
                        variant="surface-quiet"
                        size="compact"
                        onClick={() =>
                          void runAction(() =>
                            owner.requestPair({ targetDeviceId: device.deviceId }),
                          )
                        }
                      >
                        配对
                      </WebuiButton>
                    ) : null}
                    {device.paired ? (
                      <WebuiButton
                        variant="quiet-action"
                        size="compact"
                        onClick={() => void runAction(() => owner.unpair(device.deviceId))}
                      >
                        取消配对
                      </WebuiButton>
                    ) : null}
                  </WebuiInline>
                </div>
              ))}
            </div>
          )}
        </WebuiStack>
      )}
    </div>
  );
}
