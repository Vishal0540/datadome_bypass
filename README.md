# DataDome Bypass

A tool to bypass DataDome bot protection, specifically designed for scraping **leboncoin.fr**. This project demonstrates how to generate valid DataDome cookies programmatically by intercepting browser fingerprinting signals.

## 📋 Overview

DataDome is a popular bot protection service that uses browser fingerprinting and behavioral analysis to detect automated traffic. This project reverse-engineers the DataDome tracking mechanism to generate valid authentication tokens (`jspl` payload) and obtain session cookies that allow automated requests to pass through the protection.

## 🚀 Features

- **Payload Generation**: Generates valid DataDome JavaScript payloads (`jspl`) using instrumented tracking scripts
- **Cookie Acquisition**: Automatically exchanges payloads for valid DataDome cookies from leboncoin's endpoint
- **Web Interface**: User-friendly HTML interface for generating and testing payloads
- **API Integration**: Built-in API endpoints for fetching protected content (e.g., BMW car listings)
- **Customizable Signals**: Load custom signal data from JSON files to mimic different browser environments

