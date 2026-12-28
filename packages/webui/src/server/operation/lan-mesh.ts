// Wire operation descriptors and validators for same-account LAN mesh.

import { WebuiErrorCode } from "../../shared/envelope.js";
import {
  LAN_MESH_GET_PAIRING_QR_OPERATION_NAME,
  LAN_MESH_GET_SETTINGS_OPERATION_NAME,
  LAN_MESH_LIST_DEVICES_OPERATION_NAME,
  LAN_MESH_REQUEST_PAIR_OPERATION_NAME,
  LAN_MESH_RESPOND_PAIR_OPERATION_NAME,
  LAN_MESH_SET_SETTINGS_OPERATION_NAME,
  LAN_MESH_UNPAIR_OPERATION_NAME,
} from "../../shared/operation-names.js";
import type {
  WebuiLanMeshDeviceList,
  WebuiLanMeshOperationResult,
  WebuiLanMeshPairingQr,
  WebuiLanMeshRequestPairInput,
  WebuiLanMeshRespondPairInput,
  WebuiLanMeshSetSettingsRequest,
  WebuiLanMeshSettings,
  WebuiLanMeshUnpairInput,
} from "../../shared/contracts/lan-mesh.js";
import type { WebuiOperation, WebuiOperationValidation } from "./operation-contract.js";

function invalid(message: string): {
  readonly ok: false;
  readonly code: typeof WebuiErrorCode.invalidBody;
  readonly message: string;
} {
  return { ok: false, code: WebuiErrorCode.invalidBody, message };
}

function validateNoBody(
  operation: string,
  body: unknown,
): WebuiOperationValidation<undefined> {
  if (body === undefined || body === null) return { ok: true, body: undefined };
  if (typeof body === "object" && !Array.isArray(body) && Object.keys(body).length === 0) {
    return { ok: true, body: undefined };
  }
  return invalid(`${operation} does not take a body`);
}

function asRecord(body: unknown): Record<string, unknown> | undefined {
  return body && typeof body === "object" && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : undefined;
}

export const lanMeshGetSettingsOperation: WebuiOperation<
  undefined,
  WebuiLanMeshSettings
> = {
  name: LAN_MESH_GET_SETTINGS_OPERATION_NAME,
  validate: (body) => validateNoBody(LAN_MESH_GET_SETTINGS_OPERATION_NAME, body),
};

export const lanMeshSetSettingsOperation: WebuiOperation<
  WebuiLanMeshSetSettingsRequest,
  WebuiLanMeshSettings
> = {
  name: LAN_MESH_SET_SETTINGS_OPERATION_NAME,
  validate: (body) => {
    const rec = asRecord(body);
    if (!rec || typeof rec.enabled !== "boolean") {
      return invalid(`${LAN_MESH_SET_SETTINGS_OPERATION_NAME} requires boolean enabled`);
    }
    return { ok: true, body: { enabled: rec.enabled } };
  },
};

export const lanMeshListDevicesOperation: WebuiOperation<
  undefined,
  WebuiLanMeshDeviceList
> = {
  name: LAN_MESH_LIST_DEVICES_OPERATION_NAME,
  validate: (body) => validateNoBody(LAN_MESH_LIST_DEVICES_OPERATION_NAME, body),
};

export const lanMeshGetPairingQrOperation: WebuiOperation<
  undefined,
  WebuiLanMeshPairingQr
> = {
  name: LAN_MESH_GET_PAIRING_QR_OPERATION_NAME,
  validate: (body) => validateNoBody(LAN_MESH_GET_PAIRING_QR_OPERATION_NAME, body),
};

export const lanMeshRequestPairOperation: WebuiOperation<
  WebuiLanMeshRequestPairInput,
  WebuiLanMeshOperationResult
> = {
  name: LAN_MESH_REQUEST_PAIR_OPERATION_NAME,
  validate: (body) => {
    const rec = asRecord(body);
    if (!rec) return invalid(`${LAN_MESH_REQUEST_PAIR_OPERATION_NAME} body must be an object`);
    const out: {
      targetDeviceId?: string;
      host?: string;
      port?: number;
      pairingCode?: string;
      qrPayload?: string;
    } = {};
    if (rec.targetDeviceId !== undefined) {
      if (typeof rec.targetDeviceId !== "string" || rec.targetDeviceId.length > 256) {
        return invalid("targetDeviceId must be a string <= 256 chars");
      }
      out.targetDeviceId = rec.targetDeviceId;
    }
    if (rec.host !== undefined) {
      if (typeof rec.host !== "string" || rec.host.length > 128) {
        return invalid("host must be a string <= 128 chars");
      }
      out.host = rec.host;
    }
    if (rec.port !== undefined) {
      if (
        typeof rec.port !== "number" ||
        !Number.isInteger(rec.port) ||
        rec.port <= 0 ||
        rec.port > 65535
      ) {
        return invalid("port must be an integer between 1 and 65535");
      }
      out.port = rec.port;
    }
    if (rec.pairingCode !== undefined) {
      if (typeof rec.pairingCode !== "string" || rec.pairingCode.length > 32) {
        return invalid("pairingCode must be a string <= 32 chars");
      }
      out.pairingCode = rec.pairingCode;
    }
    if (rec.qrPayload !== undefined) {
      if (typeof rec.qrPayload !== "string" || rec.qrPayload.length > 2048) {
        return invalid("qrPayload must be a string <= 2048 chars");
      }
      out.qrPayload = rec.qrPayload;
    }
    return { ok: true, body: out };
  },
};

export const lanMeshRespondPairOperation: WebuiOperation<
  WebuiLanMeshRespondPairInput,
  WebuiLanMeshOperationResult
> = {
  name: LAN_MESH_RESPOND_PAIR_OPERATION_NAME,
  validate: (body) => {
    const rec = asRecord(body);
    if (
      !rec ||
      typeof rec.requestId !== "string" ||
      !rec.requestId.trim() ||
      rec.requestId.length > 256 ||
      typeof rec.approve !== "boolean"
    ) {
      return invalid(
        `${LAN_MESH_RESPOND_PAIR_OPERATION_NAME} requires requestId string and approve boolean`,
      );
    }
    return { ok: true, body: { requestId: rec.requestId, approve: rec.approve } };
  },
};

export const lanMeshUnpairOperation: WebuiOperation<
  WebuiLanMeshUnpairInput,
  WebuiLanMeshOperationResult
> = {
  name: LAN_MESH_UNPAIR_OPERATION_NAME,
  validate: (body) => {
    const rec = asRecord(body);
    if (
      !rec ||
      typeof rec.deviceId !== "string" ||
      !rec.deviceId.trim() ||
      rec.deviceId.length > 256
    ) {
      return invalid(`${LAN_MESH_UNPAIR_OPERATION_NAME} requires deviceId string`);
    }
    return { ok: true, body: { deviceId: rec.deviceId } };
  },
};
