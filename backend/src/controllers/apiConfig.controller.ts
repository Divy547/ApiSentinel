import type { Request, Response } from 'express';
import { ApiConfigModel } from '../models/apiConfig.models.js';
import { ApiMonitorLogModel } from '../models/apiMonitorLog.model.js';

export async function createApiConfig(req: Request, res: Response) {
  const config = await ApiConfigModel.create(req.body);
  res.status(201).json(config);
}

export async function getAllApiConfigs(req: Request, res: Response) {
  const configs = await ApiConfigModel.find().sort({ createdAt: -1 });
  res.json(configs);
}

export async function getApiConfigById(req: Request, res: Response) {
  const config = await ApiConfigModel.findById(req.params.id);

  if (!config) {
    return res.status(404).json({ message: 'Config not found' });
  }

  res.json(config);
}

export async function getConfigsWithStatus(req: Request, res: Response) {
  const data = await ApiConfigModel.aggregate([
    { $sort: { createdAt: -1 } },
    {
      $lookup: {
        from: ApiMonitorLogModel.collection.name,
        localField: "_id",
        foreignField: "apiConfigId",
        pipeline: [{ $sort: { checkedAt: -1 } }, { $limit: 1 }],
        as: "latest",
      },
    },
    { $set: { latest: { $first: "$latest" } } },
  ]);

  res.json(data);
}

export async function updateApiConfig(req: any, res: any) {
  const { id } = req.params;
  const updated = await ApiConfigModel.findByIdAndUpdate(id, req.body, { new: true, runValidators: true });
  if (!updated) return res.status(404).json({ message: "Config not found" });
  res.json(updated);
}

export async function deleteApiConfig(req: any, res: any) {
  const { id } = req.params;
  const deleted = await ApiConfigModel.findByIdAndDelete(id);
  if (!deleted) return res.status(404).json({ message: "Config not found" });
  await ApiMonitorLogModel.deleteMany({ apiConfigId: id });
  res.json({ message: "Deleted", id });
}
