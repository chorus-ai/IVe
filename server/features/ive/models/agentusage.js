"use strict";

/**
 * One row per agent question that reached the model: who asked, which model,
 * and the tokens it took (summed over every model call for that question).
 * The question text is deliberately not stored.
 */
const AgentUsageModel = function (sequelize, DataTypes) {
  return sequelize.define(
    "iveAgentUsage",
    {
      id: {
        primaryKey: true,
        autoIncrement: true,
        type: DataTypes.INTEGER,
      },
      userId: { type: DataTypes.INTEGER, allowNull: false },
      model: { type: DataTypes.STRING, allowNull: false },
      // "plan" | "text" | the error status (e.g. "422", "502")
      outcome: { type: DataTypes.STRING, allowNull: false },
      modelCalls: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      inputTokens: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      outputTokens: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      cacheWriteTokens: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      cacheReadTokens: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      durationMs: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    },
    {
      timestamps: true,
      updatedAt: false,
      indexes: [{ fields: ["userId", "createdAt"] }],
    }
  );
};

module.exports = AgentUsageModel;
